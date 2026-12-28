CREATE TABLE `record_document_keeps` (
  `document_id` VARCHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `user_id` VARCHAR(191) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `kept_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`document_id`, `user_id`),
  INDEX `record_document_keeps_user_id_kept_at_idx` (`user_id`, `kept_at`),
  CONSTRAINT `record_document_keeps_document_id_fkey` FOREIGN KEY (`document_id`) REFERENCES `record_documents` (`id`) ON DELETE CASCADE ON UPDATE CASCADE,
  CONSTRAINT `record_document_keeps_user_id_fkey` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
);

-- Earlier kept files did not record who chose them. Assign those still linked
-- to a record to their creator so existing selections remain available.
INSERT IGNORE INTO `record_document_keeps` (`document_id`, `user_id`)
SELECT d.`id`, r.`created_by_id`
FROM `record_documents` d
JOIN `records` r ON r.`id` = d.`record_id`
JOIN `users` u ON u.`id` = r.`created_by_id` AND u.`role` = 'ADMINISTRATION'
WHERE d.`kept` = TRUE;
