import type { Kysely } from 'kysely'

/**
 * Notes in a tree (ADR 0016), stored with the pages under the kind `note`, and the pages each
 * text links to (ADR 0017). A target is a kind and a key, not a row: it may not exist.
 */
export async function up(db: Kysely<unknown>): Promise<void> {
  // One column at a time: SQLite cannot add two in one statement.
  await db.schema.alterTable('notes').addColumn('title', 'text').execute()
  await db.schema.alterTable('notes').addColumn('parent_key', 'text').execute()

  await db.schema
    .createTable('note_links')
    .addColumn('note_id', 'text', (c) => c.notNull().references('notes.id').onDelete('cascade'))
    .addColumn('target_kind', 'text', (c) => c.notNull())
    .addColumn('target_key', 'text', (c) => c.notNull())
    .addPrimaryKeyConstraint('note_links_pk', ['note_id', 'target_kind', 'target_key'])
    .execute()
  await db.schema
    .createIndex('note_links_target')
    .on('note_links')
    .columns(['target_kind', 'target_key'])
    .execute()
}

export async function down(db: Kysely<unknown>): Promise<void> {
  await db.schema.dropTable('note_links').execute()
  await db.schema.alterTable('notes').dropColumn('parent_key').execute()
  await db.schema.alterTable('notes').dropColumn('title').execute()
}
