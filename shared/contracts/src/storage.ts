/**
 * 图片附件上传存储模式（upload.storageMode）：
 * local=服务端磁盘；oss/cos/obs=对应云厂商对象存储（预签名 PUT 直传）。
 */
export type StorageMode = 'local' | 'oss' | 'cos' | 'obs';

/** 预签名上传票据：仅用于图片附件直传；归档链路不复用此 URL。 */
export interface UploadTicketVO {
  uploadUrl: string;
  key: string;
  publicUrl: string;
  expiration: string;
}
