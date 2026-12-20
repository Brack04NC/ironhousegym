import { getTableColumns, getTableName } from 'drizzle-orm';
import * as schema from '../../db/schema';

const quoteIdentifier = (name: string) => '"' + name.replaceAll('"', '""') + '"';

// SQLite resolves every qualified column while preparing the query. WHERE 0
// lets the same probe work on an empty database without reading member rows.
const checks = Object.values(schema).map(table => {
  const columns = Object.values(getTableColumns(table)).map(column => 't.' + quoteIdentifier(column.name));
  return `EXISTS (SELECT ${columns.join(', ')} FROM ${quoteIdentifier(getTableName(table))} AS t WHERE 0)`;
});
// The deletion trigger is installed by SQL and is not part of the table metadata.
checks.push("NOT EXISTS (SELECT 1 FROM sqlite_master WHERE type='trigger' AND tbl_name='entries' AND name='workout_session_entry_removed')");
// Independent subqueries stay within D1’s compound SELECT limit.
export const schemaProbe = `SELECT (${checks.join(' OR ')}) AS checked`;
