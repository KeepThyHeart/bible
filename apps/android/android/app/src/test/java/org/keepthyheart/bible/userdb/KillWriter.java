package org.keepthyheart.bible.userdb;

import java.io.File;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.List;

/** The child process of {@link KillMidWriteTest}: writes big batches forever, printing "ACK n" after each commit returns. */
public final class KillWriter {
  public static final int ROWS_PER_BATCH = 200;
  public static final int BODY_BYTES = 20_000;

  public static void main(String[] args) throws Exception {
    File db = new File(args[0]);
    try (UserDbStore st = new UserDbStore(new JdbcBackend(db))) {
      st.apply(Arrays.asList(new UserDbStore.Stmt("CREATE TABLE IF NOT EXISTS note (id INTEGER PRIMARY KEY, batch INTEGER, body TEXT)", null)));
      char[] fill = new char[BODY_BYTES];
      Arrays.fill(fill, 'x');
      String body = new String(fill);
      int batch = 1;
      try (SqlBackend r = new JdbcBackend(db)) {
        batch = ((Number) r.query("SELECT COALESCE(MAX(batch), 0) + 1 AS n FROM note", null).get(0).get("n")).intValue();
      }
      for (;; batch++) {
        List<UserDbStore.Stmt> b = new ArrayList<>();
        for (int i = 0; i < ROWS_PER_BATCH; i++) b.add(new UserDbStore.Stmt("INSERT INTO note (batch, body) VALUES (?, ?)", new Object[] {batch, body}));
        st.apply(b);
        System.out.println("ACK " + batch);
        System.out.flush();
      }
    }
  }
}
