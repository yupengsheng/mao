import { describe, expect, it, vi } from 'vitest';
import type * as Lark from '@larksuiteoapi/node-sdk';
import { feishuFileTypeOf, feishuSendTargetOf, sendFeishuFile, sendFeishuImage } from './media-sender.js';

function makeClient(): Lark.Client & {
  im: { v1: { image: { create: ReturnType<typeof vi.fn> }; file: { create: ReturnType<typeof vi.fn> }; message: { create: ReturnType<typeof vi.fn>; reply: ReturnType<typeof vi.fn> } } };
} {
  const client = {
    im: {
      v1: {
        image: { create: vi.fn() },
        file: { create: vi.fn() },
        message: { create: vi.fn(), reply: vi.fn() },
      },
    },
  };
  return client as never;
}

describe('feishuSendTargetOf', () => {
  it('parses p2p identity prefix and group chat as chat_id', () => {
    expect(feishuSendTargetOf('1', 'p2p:union:on_abc')).toEqual({ appId: '1', receiveId: 'on_abc', receiveIdType: 'union_id' });
    expect(feishuSendTargetOf('1', 'p2p:open:ou_def')).toEqual({ appId: '1', receiveId: 'ou_def', receiveIdType: 'open_id' });
    expect(feishuSendTargetOf('1', 'oc_chat')).toEqual({ appId: '1', receiveId: 'oc_chat', receiveIdType: 'chat_id' });
    expect(() => feishuSendTargetOf('1', 'p2p:on_legacy')).toThrow('缺少身份类型前缀');
  });
});

describe('feishuFileTypeOf', () => {
  it('maps known extensions and falls back to stream', () => {
    expect(feishuFileTypeOf('a.mp4')).toBe('mp4');
    expect(feishuFileTypeOf('报告.PDF')).toBe('pdf');
    expect(feishuFileTypeOf('b.docx')).toBe('doc');
    expect(feishuFileTypeOf('c.xlsx')).toBe('xls');
    expect(feishuFileTypeOf('d.pptx')).toBe('ppt');
    expect(feishuFileTypeOf('e.zip')).toBe('stream');
    expect(feishuFileTypeOf('noext')).toBe('stream');
  });
});

describe('sendFeishuImage', () => {
  it('uploads then sends an image message to the target', async () => {
    const client = makeClient();
    client.im.v1.image.create.mockResolvedValue({ image_key: 'img_v2' });
    client.im.v1.message.create.mockResolvedValue({ code: 0 });

    await sendFeishuImage(client, { appId: '1', receiveId: 'oc_chat', receiveIdType: 'chat_id' }, Buffer.from('png'));

    expect(client.im.v1.image.create).toHaveBeenCalledWith({ data: { image_type: 'message', image: Buffer.from('png') } });
    expect(client.im.v1.message.create).toHaveBeenCalledWith({
      params: { receive_id_type: 'chat_id' },
      data: { receive_id: 'oc_chat', msg_type: 'image', content: JSON.stringify({ image_key: 'img_v2' }) },
    });
  });

  it('throws when upload returns no image key', async () => {
    const client = makeClient();
    client.im.v1.image.create.mockResolvedValue(null);
    await expect(sendFeishuImage(client, feishuSendTargetOf('1', 'oc_chat'), Buffer.from('png'))).rejects.toThrow('飞书图片上传失败');
  });

  it('sends p2p target once with the identity type encoded in the prefix', async () => {
    const client = makeClient();
    client.im.v1.image.create.mockResolvedValue({ image_key: 'img_v2' });
    client.im.v1.message.create
      .mockResolvedValueOnce({ code: 99992400, msg: 'user not found' });

    await expect(sendFeishuImage(client, feishuSendTargetOf('1', 'p2p:union:on_abc'), Buffer.from('png')))
      .rejects.toThrow('code=99992400, msg=user not found');

    // 不做"猜身份重试"：失败一次即抛出真实错误码。
    expect(client.im.v1.message.create).toHaveBeenCalledTimes(1);
    expect(client.im.v1.message.create).toHaveBeenCalledWith({
      params: { receive_id_type: 'union_id' },
      data: expect.objectContaining({ receive_id: 'on_abc' }),
    });
  });
});

describe('sendFeishuFile', () => {
  it('uploads with mapped file type and basename, then sends a file message', async () => {
    const client = makeClient();
    client.im.v1.file.create.mockResolvedValue({ file_key: 'file_v3' });
    client.im.v1.message.create.mockResolvedValue({ code: 0 });

    await sendFeishuFile(client, feishuSendTargetOf('1', 'oc_chat'), '/tmp/dir/报告.pdf', Buffer.from('pdf'));

    expect(client.im.v1.file.create).toHaveBeenCalledWith({
      data: { file_type: 'pdf', file_name: '报告.pdf', file: Buffer.from('pdf') },
    });
    expect(client.im.v1.message.create).toHaveBeenCalledWith({
      params: { receive_id_type: 'chat_id' },
      data: { receive_id: 'oc_chat', msg_type: 'file', content: JSON.stringify({ file_key: 'file_v3' }) },
    });
  });

  it('throws when upload returns no file key', async () => {
    const client = makeClient();
    client.im.v1.file.create.mockResolvedValue(null);
    await expect(sendFeishuFile(client, feishuSendTargetOf('1', 'oc_chat'), 'a.pdf', Buffer.from('pdf'))).rejects.toThrow('飞书文件上传失败');
  });
});

describe('reply mode (replyMessageId)', () => {
  it('sendFeishuImage uses message.reply when replyMessageId is set', async () => {
    const client = makeClient();
    client.im.v1.image.create.mockResolvedValue({ image_key: 'img_v2' });
    client.im.v1.message.reply.mockResolvedValue({ code: 0, data: { message_id: 'om_reply' } });

    const target = { ...feishuSendTargetOf('1', 'oc_chat'), replyMessageId: 'om_trigger' };
    const messageId = await sendFeishuImage(client, target, Buffer.from('png'));

    expect(client.im.v1.message.reply).toHaveBeenCalledWith({
      path: { message_id: 'om_trigger' },
      data: { msg_type: 'image', content: JSON.stringify({ image_key: 'img_v2' }) },
    });
    expect(client.im.v1.message.create).not.toHaveBeenCalled();
    expect(messageId).toBe('om_reply');
  });

  it('sendFeishuFile uses message.reply when replyMessageId is set', async () => {
    const client = makeClient();
    client.im.v1.file.create.mockResolvedValue({ file_key: 'file_v3' });
    client.im.v1.message.reply.mockResolvedValue({ code: 0, data: { message_id: 'om_reply' } });

    const target = { ...feishuSendTargetOf('1', 'oc_chat'), replyMessageId: 'om_trigger' };
    const messageId = await sendFeishuFile(client, target, 'a.pdf', Buffer.from('pdf'));

    expect(client.im.v1.message.reply).toHaveBeenCalledWith({
      path: { message_id: 'om_trigger' },
      data: { msg_type: 'file', content: JSON.stringify({ file_key: 'file_v3' }) },
    });
    expect(client.im.v1.message.create).not.toHaveBeenCalled();
    expect(messageId).toBe('om_reply');
  });

  it('falls back to message.create when replyMessageId is absent', async () => {
    const client = makeClient();
    client.im.v1.image.create.mockResolvedValue({ image_key: 'img_v2' });
    client.im.v1.message.create.mockResolvedValue({ code: 0, data: { message_id: 'om_new' } });

    const target = feishuSendTargetOf('1', 'oc_chat'); // no replyMessageId
    const messageId = await sendFeishuImage(client, target, Buffer.from('png'));

    expect(client.im.v1.message.reply).not.toHaveBeenCalled();
    expect(client.im.v1.message.create).toHaveBeenCalled();
    expect(messageId).toBe('om_new');
  });

  it('falls back to message.create when reply throws 230011 (message withdrawn)', async () => {
    const client = makeClient();
    client.im.v1.image.create.mockResolvedValue({ image_key: 'img_v2' });
    client.im.v1.message.reply.mockRejectedValue({
      message: 'Request failed with status code 400',
      response: { status: 400, data: { code: 230011, msg: 'The message was withdrawn.' } },
    });
    client.im.v1.message.create.mockResolvedValue({ code: 0, data: { message_id: 'om_new' } });

    const target = { ...feishuSendTargetOf('1', 'p2p:union:on_abc'), replyMessageId: 'om_recalled' };
    const messageId = await sendFeishuImage(client, target, Buffer.from('png'));

    expect(client.im.v1.message.create).toHaveBeenCalledWith({
      params: { receive_id_type: 'union_id' },
      data: { receive_id: 'on_abc', msg_type: 'image', content: JSON.stringify({ image_key: 'img_v2' }) },
    });
    expect(messageId).toBe('om_new');
  });

  it('does not fall back when the bot is no longer in the chat', async () => {
    const client = makeClient();
    client.im.v1.file.create.mockResolvedValue({ file_key: 'file_v3' });
    client.im.v1.message.reply.mockRejectedValue({
      message: 'Request failed with status code 400',
      response: { status: 400, data: { code: 230002, msg: 'Bot/User can NOT be out of the chat.' } },
    });

    const target = { ...feishuSendTargetOf('1', 'oc_chat'), replyMessageId: 'om_trigger' };
    await expect(sendFeishuFile(client, target, 'a.pdf', Buffer.from('pdf')))
      .rejects.toThrow('飞书文件消息回复失败 (code=230002 msg=Bot/User can NOT be out of the chat.)');
    expect(client.im.v1.message.create).not.toHaveBeenCalled();
  });

  it('only falls back for anchor errors when reply resolves with a business error', async () => {
    const client = makeClient();
    client.im.v1.image.create.mockResolvedValue({ image_key: 'img_v2' });
    client.im.v1.message.reply.mockResolvedValue({ code: 230011, msg: 'The message was withdrawn.' });
    client.im.v1.message.create.mockResolvedValue({ code: 0, data: { message_id: 'om_new' } });

    const target = { ...feishuSendTargetOf('1', 'oc_chat'), replyMessageId: 'om_recalled' };
    await expect(sendFeishuImage(client, target, Buffer.from('png'))).resolves.toBe('om_new');
    expect(client.im.v1.message.create).toHaveBeenCalled();
  });

  it('does not fall back for a resolved bot-not-in-chat business error', async () => {
    const client = makeClient();
    client.im.v1.image.create.mockResolvedValue({ image_key: 'img_v2' });
    client.im.v1.message.reply.mockResolvedValue({ code: 230002, msg: 'Bot/User can NOT be out of the chat.' });

    const target = { ...feishuSendTargetOf('1', 'oc_chat'), replyMessageId: 'om_trigger' };
    await expect(sendFeishuImage(client, target, Buffer.from('png')))
      .rejects.toThrow('飞书图片消息回复失败: code=230002, msg=Bot/User can NOT be out of the chat.');
    expect(client.im.v1.message.create).not.toHaveBeenCalled();
  });

  it('does not fall back for a non-anchor reply business error', async () => {
    const client = makeClient();
    client.im.v1.image.create.mockResolvedValue({ image_key: 'img_v2' });
    client.im.v1.message.reply.mockResolvedValue({ code: 230020, msg: 'bot is not available' });

    const target = { ...feishuSendTargetOf('1', 'oc_chat'), replyMessageId: 'om_trigger' };
    await expect(sendFeishuImage(client, target, Buffer.from('png')))
      .rejects.toThrow('飞书图片消息回复失败: code=230020, msg=bot is not available');
    expect(client.im.v1.message.create).not.toHaveBeenCalled();
  });

  it('does not fall back for a network or unknown reply error', async () => {
    const client = makeClient();
    client.im.v1.image.create.mockResolvedValue({ image_key: 'img_v2' });
    client.im.v1.message.reply.mockRejectedValue(new Error('timeout'));

    const target = { ...feishuSendTargetOf('1', 'oc_chat'), replyMessageId: 'om_trigger' };
    await expect(sendFeishuImage(client, target, Buffer.from('png'))).rejects.toThrow('timeout');
    expect(client.im.v1.message.create).not.toHaveBeenCalled();
  });

  it('does not fall back for a non-anchor SDK error and exposes code and msg', async () => {
    const client = makeClient();
    client.im.v1.image.create.mockResolvedValue({ image_key: 'img_v2' });
    client.im.v1.message.reply.mockRejectedValue({
      message: 'Request failed with status code 400',
      response: { status: 400, data: { code: 230020, msg: 'bot is not available' } },
    });

    const target = { ...feishuSendTargetOf('1', 'oc_chat'), replyMessageId: 'om_trigger' };
    await expect(sendFeishuImage(client, target, Buffer.from('png')))
      .rejects.toThrow('飞书图片消息回复失败 (code=230020 msg=bot is not available)');
    expect(client.im.v1.message.create).not.toHaveBeenCalled();
  });
});

describe('Feishu API error details', () => {
  it('exposes business code and message for image upload errors', async () => {
    const client = makeClient();
    client.im.v1.image.create.mockRejectedValue({
      message: 'Request failed with status code 400',
      response: { status: 400, data: { code: 234006, msg: 'image size exceeds limit' } },
    });

    await expect(sendFeishuImage(client, feishuSendTargetOf('1', 'oc_chat'), Buffer.from('png')))
      .rejects.toThrow('飞书图片上传失败 (code=234006 msg=image size exceeds limit)');
  });

  it('exposes business code and message for file upload errors', async () => {
    const client = makeClient();
    client.im.v1.file.create.mockRejectedValue({
      message: 'Request failed with status code 400',
      response: { status: 400, data: { code: 234003, msg: 'File not in msg' } },
    });

    await expect(sendFeishuFile(client, feishuSendTargetOf('1', 'oc_chat'), 'a.pdf', Buffer.from('pdf')))
      .rejects.toThrow('飞书文件上传失败 (code=234003 msg=File not in msg)');
  });

  it('exposes business code and message for ordinary message send errors', async () => {
    const client = makeClient();
    client.im.v1.file.create.mockResolvedValue({ file_key: 'file_v3' });
    client.im.v1.message.create.mockRejectedValue({
      message: 'Request failed with status code 400',
      response: { status: 400, data: { code: 99992400, msg: 'user not found' } },
    });

    await expect(sendFeishuFile(client, feishuSendTargetOf('1', 'p2p:union:on_abc'), 'a.pdf', Buffer.from('pdf')))
      .rejects.toThrow('飞书文件消息发送失败 (code=99992400 msg=user not found)');
  });
});
