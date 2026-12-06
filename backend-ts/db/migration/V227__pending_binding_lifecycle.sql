-- 待绑定消息生命周期统一（飞书 / 钉钉同一套口径，上游 V216，本分支编号 V227）：
-- 1) 记录有效期 = 绑定链接有效期（ECP 5 分钟 / 密码 15 分钟），过期后再给 1 小时救援窗口，之后置 EXPIRED；
-- 2) 启动恢复只救「补投中断」（CLAIMED 卡住 / 绑定成功但补投丢失），不再重启重发绑定卡、不再重跑超期消息；
-- 3) 两侧字段对齐：飞书补 expires_at，钉钉补 message_id / card_message_id，均补 (status, expires_at) 索引。
--
-- 幂等：TS 后端 Flyway 通过 mysql2 逐条下发，不支持 DELIMITER / 存储过程，
-- 条件 DDL 用 SET @ddl + PREPARE 表达（与 V080 / V168 同范式）。
-- 飞书存量行用「expires_at IS NULL」作为未回填标记：先加可空列，回填后收紧为 NOT NULL，
-- 重复执行时回填语句命中 0 行，不会把新行的有效期改回 created_at。
-- 开头的 DELETE 仅作占位语句，规避 mysql2 对 SET 开头多语句的解析问题，无实际作用。

-- 钉钉：新增 message_id / card_message_id（存量行 status 一并判过期，只能加列前判断）。
DELETE FROM `dingtalk_pending_binding_message` WHERE 0;
SET @dingtalk_lifecycle_backfill := (
    SELECT IF(COUNT(*) = 0,
        "UPDATE `dingtalk_pending_binding_message` SET `status` = 'EXPIRED' WHERE `status` IN ('PENDING', 'SENT', 'CLAIMED')",
        'DELETE FROM `dingtalk_pending_binding_message` WHERE 0')
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_pending_binding_message'
      AND COLUMN_NAME = 'message_id'
);
PREPARE dingtalk_lifecycle_backfill FROM @dingtalk_lifecycle_backfill;
EXECUTE dingtalk_lifecycle_backfill;
DEALLOCATE PREPARE dingtalk_lifecycle_backfill;

DELETE FROM `dingtalk_pending_binding_message` WHERE 0;
SET @add_dingtalk_message_id := (
    SELECT IF(COUNT(*) = 0,
        'ALTER TABLE `dingtalk_pending_binding_message` ADD COLUMN `message_id` VARCHAR(128) NULL COMMENT ''原始入站消息 id'' AFTER `bot_id`',
        'DELETE FROM `dingtalk_pending_binding_message` WHERE 0')
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_pending_binding_message'
      AND COLUMN_NAME = 'message_id'
);
PREPARE add_dingtalk_message_id FROM @add_dingtalk_message_id;
EXECUTE add_dingtalk_message_id;
DEALLOCATE PREPARE add_dingtalk_message_id;

DELETE FROM `dingtalk_pending_binding_message` WHERE 0;
SET @add_dingtalk_card_message_id := (
    SELECT IF(COUNT(*) = 0,
        'ALTER TABLE `dingtalk_pending_binding_message` ADD COLUMN `card_message_id` VARCHAR(128) NULL COMMENT ''绑定卡片实例 id（仅留痕）'' AFTER `message_id`',
        'DELETE FROM `dingtalk_pending_binding_message` WHERE 0')
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_pending_binding_message'
      AND COLUMN_NAME = 'card_message_id'
);
PREPARE add_dingtalk_card_message_id FROM @add_dingtalk_card_message_id;
EXECUTE add_dingtalk_card_message_id;
DEALLOCATE PREPARE add_dingtalk_card_message_id;

DELETE FROM `dingtalk_pending_binding_message` WHERE 0;
SET @add_dingtalk_status_expires_index := (
    SELECT IF(COUNT(*) = 0,
        'ALTER TABLE `dingtalk_pending_binding_message` ADD INDEX `idx_dingtalk_pending_binding_status_expires` (`status`, `expires_at`), ALGORITHM=INPLACE, LOCK=NONE',
        'DELETE FROM `dingtalk_pending_binding_message` WHERE 0')
    FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'dingtalk_pending_binding_message'
      AND INDEX_NAME = 'idx_dingtalk_pending_binding_status_expires'
);
PREPARE add_dingtalk_status_expires_index FROM @add_dingtalk_status_expires_index;
EXECUTE add_dingtalk_status_expires_index;
DEALLOCATE PREPARE add_dingtalk_status_expires_index;

-- 飞书：新增 expires_at（先可空，回填后收紧）。
DELETE FROM `feishu_pending_binding_message` WHERE 0;
SET @add_feishu_expires_at := (
    SELECT IF(COUNT(*) = 0,
        'ALTER TABLE `feishu_pending_binding_message` ADD COLUMN `expires_at` DATETIME NULL COMMENT ''绑定链接有效期（过期后不再参与 claim/恢复）'' AFTER `replayed_at`',
        'DELETE FROM `feishu_pending_binding_message` WHERE 0')
    FROM INFORMATION_SCHEMA.COLUMNS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_pending_binding_message'
      AND COLUMN_NAME = 'expires_at'
);
PREPARE add_feishu_expires_at FROM @add_feishu_expires_at;
EXECUTE add_feishu_expires_at;
DEALLOCATE PREPARE add_feishu_expires_at;

-- 存量行没有有效期语义：按创建时间回填并直接判过期，避免上线后仍被恢复重放。
-- 只有刚加列时 expires_at 才为 NULL，重复执行命中 0 行。
UPDATE `feishu_pending_binding_message`
   SET `expires_at` = `created_at`,
       `status` = IF(`status` IN ('PENDING', 'SENT', 'CLAIMED'), 'EXPIRED', `status`)
 WHERE `expires_at` IS NULL;

-- 收紧为 NOT NULL：回填后无 NULL，重复执行只是同一列定义的幂等重建。
ALTER TABLE `feishu_pending_binding_message`
  MODIFY COLUMN `expires_at` DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP COMMENT '绑定链接有效期（过期后不再参与 claim/恢复）';

DELETE FROM `feishu_pending_binding_message` WHERE 0;
SET @add_feishu_status_expires_index := (
    SELECT IF(COUNT(*) = 0,
        'ALTER TABLE `feishu_pending_binding_message` ADD INDEX `idx_feishu_pending_binding_status_expires` (`status`, `expires_at`), ALGORITHM=INPLACE, LOCK=NONE',
        'DELETE FROM `feishu_pending_binding_message` WHERE 0')
    FROM INFORMATION_SCHEMA.STATISTICS
    WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = 'feishu_pending_binding_message'
      AND INDEX_NAME = 'idx_feishu_pending_binding_status_expires'
);
PREPARE add_feishu_status_expires_index FROM @add_feishu_status_expires_index;
EXECUTE add_feishu_status_expires_index;
DEALLOCATE PREPARE add_feishu_status_expires_index;