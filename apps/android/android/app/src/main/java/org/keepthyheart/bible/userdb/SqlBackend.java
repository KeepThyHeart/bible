package org.keepthyheart.bible.userdb;

import java.io.File;
import java.util.List;
import java.util.Map;

/**
 * The SQLite connection under {@link UserDbStore}. Production: SQLCipher ({@link CipherBackend}). Unit tests and the
 * scripted kill test: plain JDBC SQLite, which is the same engine, so the pragmas and transactions behave the same.
 */
public interface SqlBackend extends AutoCloseable {
  void exec(String sql, Object[] args) throws Exception;

  List<Map<String, Object>> query(String sql, Object[] args) throws Exception;

  void begin() throws Exception;

  void commit() throws Exception;

  void rollback();

  /** The ATTACH statement that opens this database's file under {@code alias} from a second, plaintext connection. */
  String attachSql(String alias);

  /** A new, unencrypted database at {@code file} (the export for the web side). */
  SqlBackend openPlain(File file) throws Exception;

  @Override
  void close();
}
