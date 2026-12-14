import { mkdirSync } from "node:fs";
import { dirname } from "node:path";
import { DatabaseSync } from "node:sqlite";

export type Message = { role: "user" | "model"; content: string };
export type Conversation = {
  id: number;
  title: string;
  personality: string;
  customPersonality: string | null;
};
export type Memory = { id: number; content: string };

const SHORT_TERM_MESSAGES = 48;

export class MikuStorage {
  private readonly db: DatabaseSync;

  constructor(filePath: string) {
    mkdirSync(dirname(filePath), { recursive: true });
    this.db = new DatabaseSync(filePath);
    this.db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000;");
    this.db.exec(`
      CREATE TABLE IF NOT EXISTS conversations (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner_id INTEGER NOT NULL,
        telegram_chat_id INTEGER NOT NULL,
        title TEXT NOT NULL,
        personality TEXT NOT NULL DEFAULT 'warm',
        custom_personality TEXT,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
        updated_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS conversations_owner ON conversations(owner_id, telegram_chat_id, id DESC);
      CREATE TABLE IF NOT EXISTS active_conversations (
        owner_id INTEGER NOT NULL,
        telegram_chat_id INTEGER NOT NULL,
        conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        PRIMARY KEY (owner_id, telegram_chat_id)
      );
      CREATE TABLE IF NOT EXISTS messages (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        conversation_id INTEGER NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
        role TEXT NOT NULL CHECK(role IN ('user', 'model')),
        content TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS messages_recent ON messages(conversation_id, id DESC);
      CREATE TABLE IF NOT EXISTS memories (
        id INTEGER PRIMARY KEY AUTOINCREMENT,
        owner_id INTEGER NOT NULL,
        content TEXT NOT NULL,
        created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
      CREATE INDEX IF NOT EXISTS memories_owner ON memories(owner_id, id DESC);
      CREATE TABLE IF NOT EXISTS creator_question_counts (
        owner_id INTEGER PRIMARY KEY,
        question_count INTEGER NOT NULL DEFAULT 0
      );
    `);
  }

  createConversation(ownerId: number, telegramChatId: number, title?: string): Conversation {
    const result = this.db.prepare(
      "INSERT INTO conversations(owner_id, telegram_chat_id, title) VALUES (?, ?, ?)",
    ).run(ownerId, telegramChatId, title?.trim().slice(0, 60) || "New conversation");
    const id = Number(result.lastInsertRowid);
    this.setActive(ownerId, telegramChatId, id);
    return this.getConversation(ownerId, telegramChatId, id)!;
  }

  getActiveConversation(ownerId: number, telegramChatId: number): Conversation {
    const row = this.db.prepare(`
      SELECT c.id, c.title, c.personality, c.custom_personality AS customPersonality
      FROM active_conversations a JOIN conversations c ON c.id = a.conversation_id
      WHERE a.owner_id = ? AND a.telegram_chat_id = ?
    `).get(ownerId, telegramChatId) as (Conversation & { customPersonality: string | null }) | undefined;
    return row ?? this.createConversation(ownerId, telegramChatId);
  }

  getConversation(ownerId: number, telegramChatId: number, id: number): Conversation | undefined {
    return this.db.prepare(`
      SELECT id, title, personality, custom_personality AS customPersonality
      FROM conversations WHERE owner_id = ? AND telegram_chat_id = ? AND id = ?
    `).get(ownerId, telegramChatId, id) as Conversation | undefined;
  }

  listConversations(ownerId: number, telegramChatId: number): Conversation[] {
    return this.db.prepare(`
      SELECT id, title, personality, custom_personality AS customPersonality
      FROM conversations WHERE owner_id = ? AND telegram_chat_id = ? ORDER BY id DESC LIMIT 20
    `).all(ownerId, telegramChatId) as Conversation[];
  }

  setActive(ownerId: number, telegramChatId: number, conversationId: number): void {
    this.db.prepare(`
      INSERT INTO active_conversations(owner_id, telegram_chat_id, conversation_id) VALUES (?, ?, ?)
      ON CONFLICT(owner_id, telegram_chat_id) DO UPDATE SET conversation_id = excluded.conversation_id
    `).run(ownerId, telegramChatId, conversationId);
  }

  setPersonality(ownerId: number, telegramChatId: number, conversationId: number, personality: string, custom: string | null): void {
    this.db.prepare(`
      UPDATE conversations SET personality = ?, custom_personality = ?, updated_at = CURRENT_TIMESTAMP
      WHERE owner_id = ? AND telegram_chat_id = ? AND id = ?
    `).run(personality, custom, ownerId, telegramChatId, conversationId);
  }

  getRecentMessages(conversationId: number): Message[] {
    return (this.db.prepare(`
      SELECT role, content FROM (
        SELECT id, role, content FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT ?
      ) ORDER BY id ASC
    `).all(conversationId, SHORT_TERM_MESSAGES) as Message[]);
  }

  saveExchange(conversationId: number, userText: string, assistantText: string): void {
    this.db.exec("BEGIN IMMEDIATE");
    try {
      const insert = this.db.prepare("INSERT INTO messages(conversation_id, role, content) VALUES (?, ?, ?)");
      insert.run(conversationId, "user", userText);
      insert.run(conversationId, "model", assistantText);
      this.db.prepare(`
        DELETE FROM messages WHERE conversation_id = ? AND id NOT IN (
          SELECT id FROM messages WHERE conversation_id = ? ORDER BY id DESC LIMIT ?
        )
      `).run(conversationId, conversationId, SHORT_TERM_MESSAGES);
      this.db.prepare("UPDATE conversations SET updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(conversationId);
      const row = this.db.prepare("SELECT title FROM conversations WHERE id = ?").get(conversationId) as { title: string } | undefined;
      if (row?.title === "New conversation") {
        const title = Array.from(userText.replace(/\s+/g, " ").trim()).slice(0, 48).join("") || "Conversation";
        this.db.prepare("UPDATE conversations SET title = ? WHERE id = ?").run(title, conversationId);
      }
      this.db.exec("COMMIT");
    } catch (error) {
      this.db.exec("ROLLBACK");
      throw error;
    }
  }

  resetConversation(conversationId: number): void {
    this.db.prepare("DELETE FROM messages WHERE conversation_id = ?").run(conversationId);
    this.db.prepare("UPDATE conversations SET title = 'New conversation', updated_at = CURRENT_TIMESTAMP WHERE id = ?").run(conversationId);
  }

  deleteConversation(ownerId: number, telegramChatId: number, conversationId: number): void {
    this.db.prepare("DELETE FROM conversations WHERE owner_id = ? AND telegram_chat_id = ? AND id = ?").run(ownerId, telegramChatId, conversationId);
  }

  addMemory(ownerId: number, content: string): number {
    const result = this.db.prepare("INSERT INTO memories(owner_id, content) VALUES (?, ?)").run(ownerId, content);
    return Number(result.lastInsertRowid);
  }

  listMemories(ownerId: number): Memory[] {
    return this.db.prepare("SELECT id, content FROM memories WHERE owner_id = ? ORDER BY id DESC LIMIT 30").all(ownerId) as Memory[];
  }

  forgetMemory(ownerId: number, id: number): boolean {
    return this.db.prepare("DELETE FROM memories WHERE owner_id = ? AND id = ?").run(ownerId, id).changes > 0;
  }

  recordCreatorQuestion(ownerId: number): number {
    const row = this.db.prepare(`
      INSERT INTO creator_question_counts(owner_id, question_count) VALUES (?, 1)
      ON CONFLICT(owner_id) DO UPDATE SET question_count = question_count + 1
      RETURNING question_count
    `).get(ownerId) as { question_count: number };
    return row.question_count;
  }

  close(): void {
    this.db.close();
  }
}
