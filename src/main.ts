import { Bot } from "grammy";
import { GoogleGenAI, type Chat } from "@google/genai";
import "dotenv/config";

const botToken = process.env.TELEGRAM_BOT_TOKEN ?? process.env.TELEGRAM_TOKEN;
const geminiApiKey = process.env.GEMINI_API_KEY;

if (!botToken || !geminiApiKey) {
  throw new Error("Missing TELEGRAM_BOT_TOKEN or GEMINI_API_KEY in .env");
}

// Initialize Telegram Bot and Gemini SDK
const bot = new Bot(botToken);
const ai = new GoogleGenAI({ apiKey: geminiApiKey });

// Store ongoing chat sessions per Telegram chat ID
const chatSessions = new Map<number, Chat>();

// Helper to get or create a chat session for a user
function getChatSession(chatId: number): Chat {
  let chat = chatSessions.get(chatId);
  if (!chat) {
    chat = ai.chats.create({
      model: "gemini-3.5-flash-lite",
      config: {
        systemInstruction:
          "You are a helpful, friendly Telegram assistant. Keep responses concise.",
      },
    });
    chatSessions.set(chatId, chat);
  }
  return chat;
}

// Split long replies so they don't exceed Telegram's 4096-character limit
function splitMessage(text: string, maxLength = 4096): string[] {
  const chunks: string[] = [];
  for (let i = 0; i < text.length; i += maxLength) {
    chunks.push(text.slice(i, i + maxLength));
  }
  return chunks;
}

// Handle /start command
bot.command("start", async (ctx) => {
  await ctx.reply(
    "Hi! Send me a message to start chatting, or use /reset to clear our conversation history."
  );
});

// Handle /reset command to clear memory
bot.command("reset", async (ctx) => {
  if (ctx.chat) {
    chatSessions.delete(ctx.chat.id);
    await ctx.reply("Conversation history cleared!");
  }
});

// Handle all incoming text messages
bot.on("message:text", async (ctx) => {
  const chatId = ctx.chat.id;
  const userMessage = ctx.message.text;

  // Show "typing..." status in Telegram while waiting for Gemini
  await ctx.replyWithChatAction("typing");

  try {
    const chat = getChatSession(chatId);
    const response = await chat.sendMessage({ message: userMessage });

    if (response.text) {
      for (const chunk of splitMessage(response.text)) {
        await ctx.reply(chunk);
      }
    } else {
      await ctx.reply("I received an empty response.");
    }
  } catch (error) {
    console.error("Gemini API Error:", error);
    await ctx.reply("Sorry, something went wrong while talking to Gemini.");
  }
});

// Start the bot using long polling
bot.start();
console.log("Bot is running...");
