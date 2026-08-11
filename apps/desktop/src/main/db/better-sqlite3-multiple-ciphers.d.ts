// better-sqlite3-multiple-ciphers is an API-compatible drop-in for
// better-sqlite3 (adds SQLCipher/PRAGMA key support). It ships no types of its
// own, so we alias it to @types/better-sqlite3.
declare module "better-sqlite3-multiple-ciphers" {
  import Database from "better-sqlite3";
  export default Database;
}
