import type * as Lark from '@larksuiteoapi/node-sdk';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { encryptAesGcmNonNull } from './crypto/aes-gcm.js';
import { createFeishuClientHelper } from './feishu-client.js';
import type { FeishuNormalizedMessage } from './feishu/types.js';

type MessageApi = {
  reply: ReturnType<typeof vi.fn>;
  create: ReturnType<typeof vi.fn>;
};

type TestClient = Lark.Client & {
  im: { v1: { message: MessageApi } };
};

function makeEvent(overrides: Partial<FeishuNormalizedMessage> = {}): FeishuNormalizedMessage {
  return {
    eventId: null,
    messageId: 'om_anchor',
    chatId: 'oc_chat',
    chatType: 'group',
    senderId: 'ou_sender',
    senderUnionId: null,
    senderType: 'user',
    messageType: 'text',
    text: 'question',
    mentions: [],
    isBotMentioned: true,
    content: null,
    rawEvent: null,
    ...overrides,
  };
}

function makeHelper() {
  const feishuBots = {
    findById: vi.fn().mockResolvedValue({
      id: 1,
      appKey: 'app_key',
      name: 'test bot',
      appId: 'app_id',
      appSecret: encryptAesGcmNonNull('app_secret', 'test-key'),
      enabled: 1,
    }),
  };
  const helper = createFeishuClientHelper({
    feishuBots: feishuBots as never,
    appSecretKey: 'test-key',
    replyMaxLength: 100,
  });
  return helper;
}

async function makeTestContext() {
  const helper = makeHelper();
  const client = (await helper.getFeishuClient(1)) as TestClient;
  client.im.v1.message.reply = vi.fn();
  client.im.v1.message.create = vi.fn();
  return { client, helper };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('sendFeishuText', () => {
  it('falls back to message.create for a withdrawn anchor error', async () => {
    const { client, helper } = await makeTestContext();
    client.im.v1.message.reply.mockRejectedValue({
      response: { data: { code: 230011, msg: 'The message was withdrawn.' } },
    });
    client.im.v1.message.create.mockResolvedValue({ data: { message_id: 'om_fallback' } });

    await expect(helper.sendFeishuText(1, makeEvent(), 'answer')).resolves.toBe('om_fallback');
    expect(client.im.v1.message.reply).toHaveBeenCalledWith({
      path: { message_id: 'om_anchor' },
      data: { msg_type: 'text', content: JSON.stringify({ text: 'answer' }) },
    });
    expect(client.im.v1.message.create).toHaveBeenCalledWith({
      params: { receive_id_type: 'chat_id' },
      data: { receive_id: 'oc_chat', msg_type: 'text', content: JSON.stringify({ text: 'answer' }) },
    });
  });

  it('does not fall back when the bot is no longer in the chat', async () => {
    const { client, helper } = await makeTestContext();
    client.im.v1.message.reply.mockRejectedValue({
      response: { data: { code: 230002, msg: 'Bot/User can NOT be out of the chat.' } },
    });

    await expect(helper.sendFeishuText(1, makeEvent(), 'answer'))
      .rejects.toThrow('飞书文本回复失败 (code=230002 msg=Bot/User can NOT be out of the chat.)');
    expect(client.im.v1.message.create).not.toHaveBeenCalled();
  });

  it('handles a resolved reply business error and only falls back for a withdrawn anchor', async () => {
    const { client, helper } = await makeTestContext();
    client.im.v1.message.reply.mockResolvedValue({ code: 230011, msg: 'The message was withdrawn.' });
    client.im.v1.message.create.mockResolvedValue({ data: { message_id: 'om_fallback' } });

    await expect(helper.sendFeishuText(1, makeEvent(), 'answer')).resolves.toBe('om_fallback');
    expect(client.im.v1.message.create).toHaveBeenCalledTimes(1);
  });

  it('does not fall back for a resolved bot-not-in-chat business error', async () => {
    const { client, helper } = await makeTestContext();
    client.im.v1.message.reply.mockResolvedValue({ code: 230002, msg: 'Bot/User can NOT be out of the chat.' });

    await expect(helper.sendFeishuText(1, makeEvent(), 'answer'))
      .rejects.toThrow('飞书文本回复失败 (code=230002 msg=Bot/User can NOT be out of the chat.)');
    expect(client.im.v1.message.create).not.toHaveBeenCalled();
  });

  it('surfaces a resolved non-anchor reply business error', async () => {
    const { client, helper } = await makeTestContext();
    client.im.v1.message.reply.mockResolvedValue({ code: 230020, msg: 'bot is not available' });

    await expect(helper.sendFeishuText(1, makeEvent(), 'answer'))
      .rejects.toThrow('飞书文本回复失败 (code=230020 msg=bot is not available)');
    expect(client.im.v1.message.create).not.toHaveBeenCalled();
  });

  it('surfaces a resolved ordinary create business error', async () => {
    const { client, helper } = await makeTestContext();
    client.im.v1.message.create.mockResolvedValue({ code: 99992400, msg: 'user not found' });

    await expect(helper.sendFeishuText(1, makeEvent({ messageId: null }), 'answer'))
      .rejects.toThrow('飞书文本消息发送失败 (code=99992400 msg=user not found)');
  });

  it('does not fall back for other reply errors and exposes code and msg', async () => {
    const { client, helper } = await makeTestContext();
    client.im.v1.message.reply.mockRejectedValue({
      response: { data: { code: 230020, msg: 'bot is not available' } },
    });

    await expect(helper.sendFeishuText(1, makeEvent(), 'answer'))
      .rejects.toThrow('飞书文本回复失败 (code=230020 msg=bot is not available)');
    expect(client.im.v1.message.create).not.toHaveBeenCalled();
  });

  it('exposes code and msg when ordinary create fails', async () => {
    const { client, helper } = await makeTestContext();
    client.im.v1.message.create.mockRejectedValue({
      response: { data: { code: 99992400, msg: 'user not found' } },
    });

    await expect(helper.sendFeishuText(1, makeEvent({ messageId: null }), 'answer'))
      .rejects.toThrow('飞书文本消息发送失败 (code=99992400 msg=user not found)');
    expect(client.im.v1.message.reply).not.toHaveBeenCalled();
  });

  it('keeps private-message targeting and reply truncation', async () => {
    const { client, helper } = await makeTestContext();
    client.im.v1.message.create.mockResolvedValue({ data: { message_id: 'om_private' } });
    const text = 'a'.repeat(101);

    await expect(helper.sendFeishuText(1, makeEvent({ chatType: 'p2p', messageId: null }), text))
      .resolves.toBe('om_private');
    expect(client.im.v1.message.create).toHaveBeenCalledWith({
      params: { receive_id_type: 'open_id' },
      data: {
        receive_id: 'ou_sender',
        msg_type: 'text',
        content: JSON.stringify({ text: `${'a'.repeat(100)}…（回复过长已截断）` }),
      },
    });
  });
});
