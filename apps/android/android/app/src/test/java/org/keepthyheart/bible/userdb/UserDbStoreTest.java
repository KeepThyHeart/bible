package org.keepthyheart.bible.userdb;

import static org.junit.Assert.assertArrayEquals;
import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertFalse;
import static org.junit.Assert.assertNotNull;
import static org.junit.Assert.assertNull;
import static org.junit.Assert.assertTrue;
import static org.junit.Assert.fail;

import java.io.File;
import java.nio.file.Files;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;
import org.junit.Rule;
import org.junit.Test;
import org.junit.rules.TemporaryFolder;

public class UserDbStoreTest {
  @Rule public TemporaryFolder tmp = new TemporaryFolder();

  static UserDbStore.Stmt s(String sql, Object... args) {
    return new UserDbStore.Stmt(sql, args);
  }

  static final List<UserDbStore.Stmt> SCHEMA = Arrays.asList(
      s("CREATE TABLE note (id INTEGER PRIMARY KEY AUTOINCREMENT, body TEXT)"),
      s("CREATE TABLE audit (n INTEGER)"),
      s("CREATE VIRTUAL TABLE note_fts USING fts5(body, content='note', content_rowid='id')"),
      s("CREATE TRIGGER note_ai AFTER INSERT ON note BEGIN INSERT INTO note_fts(rowid, body) VALUES (new.id, new.body); INSERT INTO audit VALUES (1); END"));

  @Test
  public void usesWalAndFullSynchronous() throws Exception {
    try (UserDbStore st = new UserDbStore(new JdbcBackend(tmp.newFile("a.db")))) {
      assertEquals("wal", st.pragma("journal_mode"));
      assertEquals("2", st.pragma("synchronous")); // FULL
    }
  }

  @Test
  public void aFailedBatchLeavesNothing() throws Exception {
    try (UserDbStore st = new UserDbStore(new JdbcBackend(tmp.newFile("b.db")))) {
      st.apply(SCHEMA);
      try {
        st.apply(Arrays.asList(s("INSERT INTO note (body) VALUES (?)", "kept?"), s("INSERT INTO no_such_table VALUES (1)")));
        fail("expected the batch to fail");
      } catch (Exception expected) {
        // rolled back
      }
      assertTrue(st.isEmpty() == false);
      st.apply(Arrays.asList(s("INSERT INTO note (body) VALUES (?)", "ok")));
    }
    try (SqlBackend b = new JdbcBackend(new File(tmp.getRoot(), "b.db"))) {
      assertEquals(1, ((Number) b.query("SELECT COUNT(*) AS n FROM note", null).get(0).get("n")).intValue());
    }
  }

  @Test
  public void emptyDatabaseHasNoImage() throws Exception {
    try (UserDbStore st = new UserDbStore(new JdbcBackend(tmp.newFile("c.db")))) {
      assertNull(st.exportImage(new File(tmp.getRoot(), "scratch.db")));
    }
  }

  @Test
  public void exportImageKeepsRowsTriggersSequencesAndFts() throws Exception {
    File scratch = new File(tmp.getRoot(), "scratch.db");
    byte[] image;
    try (UserDbStore st = new UserDbStore(new JdbcBackend(tmp.newFile("d.db")))) {
      st.apply(SCHEMA);
      List<UserDbStore.Stmt> rows = new ArrayList<>();
      for (int i = 0; i < 20; i++) rows.add(s("INSERT INTO note (body) VALUES (?)", "grace " + i));
      rows.add(s("DELETE FROM note WHERE id = 20"));
      st.apply(rows);
      image = st.exportImage(scratch);
    }
    assertNotNull(image);
    assertFalse("the scratch plaintext copy must be removed", scratch.exists());
    File out = tmp.newFile("image.db");
    Files.write(out.toPath(), image);
    try (SqlBackend b = new JdbcBackend(out)) {
      assertEquals(19, ((Number) b.query("SELECT COUNT(*) AS n FROM note", null).get(0).get("n")).intValue());
      // the triggers did not run during the copy: audit holds the 20 original firings, not 39
      assertEquals(20, ((Number) b.query("SELECT COUNT(*) AS n FROM audit", null).get(0).get("n")).intValue());
      assertEquals(19, ((Number) b.query("SELECT COUNT(*) AS n FROM note_fts WHERE note_fts MATCH 'grace'", null).get(0).get("n")).intValue());
      assertEquals(20, ((Number) b.query("SELECT seq FROM sqlite_sequence WHERE name='note'", null).get(0).get("seq")).intValue());
      assertEquals("ok", String.valueOf(b.query("PRAGMA integrity_check", null).get(0).values().iterator().next()));
      b.exec("INSERT INTO note (body) VALUES ('after')", null); // triggers are live again
      assertEquals(21, ((Number) b.query("SELECT COUNT(*) AS n FROM audit", null).get(0).get("n")).intValue());
    }
  }

  @Test
  public void blobsSurviveTheBatch() throws Exception {
    byte[] blob = {0, 1, 2, (byte) 255};
    try (UserDbStore st = new UserDbStore(new JdbcBackend(tmp.newFile("e.db")))) {
      st.apply(Arrays.asList(s("CREATE TABLE t (b BLOB)"), s("INSERT INTO t VALUES (?)", (Object) blob)));
    }
    try (SqlBackend b = new JdbcBackend(new File(tmp.getRoot(), "e.db"))) {
      assertArrayEquals(blob, (byte[]) b.query("SELECT b FROM t", null).get(0).get("b"));
    }
  }
}
