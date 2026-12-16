package org.keepthyheart.bible.userdb;

import java.io.File;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.PreparedStatement;
import java.sql.ResultSet;
import java.sql.ResultSetMetaData;
import java.sql.SQLException;
import java.util.ArrayList;
import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/** Plain-SQLite stand-in for SQLCipher in JVM tests (same engine, no key). */
public final class JdbcBackend implements SqlBackend {
  private final Connection c;
  private final File file;

  public JdbcBackend(File file) throws SQLException {
    this.file = file;
    this.c = DriverManager.getConnection("jdbc:sqlite:" + file.getPath());
    this.c.setAutoCommit(true);
  }

  @Override
  public void exec(String sql, Object[] args) throws SQLException {
    try (PreparedStatement ps = c.prepareStatement(sql)) {
      if (args != null) for (int i = 0; i < args.length; i++) ps.setObject(i + 1, args[i]);
      ps.execute();
    }
  }

  @Override
  public List<Map<String, Object>> query(String sql, Object[] args) throws SQLException {
    List<Map<String, Object>> out = new ArrayList<>();
    try (PreparedStatement ps = c.prepareStatement(sql)) {
      if (args != null) for (int i = 0; i < args.length; i++) ps.setObject(i + 1, args[i]);
      if (!ps.execute()) return out;
      try (ResultSet rs = ps.getResultSet()) {
        ResultSetMetaData md = rs.getMetaData();
        while (rs.next()) {
          Map<String, Object> row = new LinkedHashMap<>();
          for (int i = 1; i <= md.getColumnCount(); i++) row.put(md.getColumnLabel(i), rs.getObject(i));
          out.add(row);
        }
      }
    }
    return out;
  }

  @Override public void begin() throws SQLException { c.setAutoCommit(false); }

  @Override
  public void commit() throws SQLException {
    c.commit();
    c.setAutoCommit(true);
  }

  @Override
  public void rollback() {
    try {
      c.rollback();
      c.setAutoCommit(true);
    } catch (SQLException ignored) {
      // closing the connection rolls back anyway
    }
  }

  @Override
  public String attachSql(String alias) {
    return "ATTACH DATABASE '" + file.getPath().replace("'", "''") + "' AS " + alias;
  }

  @Override
  public SqlBackend openPlain(File f) throws SQLException {
    return new JdbcBackend(f);
  }

  @Override
  public void close() {
    try {
      c.close();
    } catch (SQLException ignored) {
      // nothing to do
    }
  }
}
