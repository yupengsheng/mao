-- V226: browser-replay 归档复用的 COS / OBS 对象存储配置。
-- provider 凭证与既有 OSS 配置同为服务端签名读写；NULL 表示尚未设置。
INSERT IGNORE INTO `system_setting` (`setting_key`, `value`, `category`, `description`, `editable`, `is_secret`) VALUES
('cos.region', NULL, '集成配置', '腾讯云 COS 地域（如 ap-guangzhou）', 1, 0),
('cos.secretId', NULL, '集成配置', '腾讯云 COS SecretId', 1, 0),
('cos.secretKey', NULL, '集成配置', '腾讯云 COS SecretKey', 1, 1),
('cos.bucket', NULL, '集成配置', '腾讯云 COS Bucket（含 APPID 后缀，如 name-1250000000）', 1, 0),
('obs.endpoint', NULL, '集成配置', '华为云 OBS 终端节点（如 obs.cn-north-4.myhuaweicloud.com）', 1, 0),
('obs.accessKeyId', NULL, '集成配置', '华为云 OBS AccessKey ID', 1, 0),
('obs.accessKeySecret', NULL, '集成配置', '华为云 OBS AccessKey Secret', 1, 1),
('obs.bucket', NULL, '集成配置', '华为云 OBS Bucket', 1, 0);
