// MIT · Copyright (c) 2026 Nivesh Gajengi
// A small Telegram Bot API client (https://core.telegram.org/bots/api): long polling and the few methods the bot uses.
// Every API error is thrown with Telegram's own description; nothing is retried silently.

export type Button = { text: string; url: string };
export type Reply = { text: string; buttons?: Button[][]; photo?: string };
export type Message = {
  message_id: number; chat: { id: number; type: string; title?: string }; from?: { id: number; username?: string; first_name?: string; is_bot?: boolean };
  text?: string; new_chat_members?: { id: number; username?: string; first_name?: string; is_bot?: boolean }[];
};
export type Update = { update_id: number; message?: Message };

export class Telegram {
  private readonly base: string;
  constructor(token: string) { this.base = `https://api.telegram.org/bot${token}`; }

  async call<T>(method: string, body: Record<string, unknown> = {}, timeoutMs = 20_000): Promise<T> {
    const r = await fetch(`${this.base}/${method}`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body), signal: AbortSignal.timeout(timeoutMs),
    });
    const j = await r.json().catch(() => ({ ok: false, description: `HTTP ${r.status}` }));
    // the token is in the URL, so errors carry only Telegram's description, never the request URL
    if (!j.ok) throw new Error(`Telegram ${method}: ${j.description ?? `HTTP ${r.status}`}`);
    return j.result as T;
  }

  getMe() { return this.call<{ id: number; username: string; first_name: string }>('getMe'); }
  updates(offset: number) { return this.call<Update[]>('getUpdates', { offset, timeout: 30, allowed_updates: ['message'] }, 40_000); }
  setCommands(commands: { command: string; description: string }[]) { return this.call('setMyCommands', { commands }); }

  send(chatId: number | string, reply: Reply, replyTo?: number) {
    if (reply.photo) return this.call<Message>('sendPhoto', {
      chat_id: chatId, photo: reply.photo, caption: reply.text, parse_mode: 'HTML',
      ...(reply.buttons ? { reply_markup: { inline_keyboard: reply.buttons } } : {}),
      ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
    });
    return this.call<Message>('sendMessage', {
      chat_id: chatId, text: reply.text, parse_mode: 'HTML', link_preview_options: { is_disabled: true },
      ...(reply.buttons ? { reply_markup: { inline_keyboard: reply.buttons } } : {}),
      ...(replyTo ? { reply_parameters: { message_id: replyTo, allow_sending_without_reply: true } } : {}),
    });
  }
}

/** Escape text for Telegram's HTML parse mode. */
export const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
