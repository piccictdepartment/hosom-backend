CREATE TABLE `record_document_versions` (
  `id` VARCHAR(36) NOT NULL,
  `document_id` VARCHAR(36) CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci NOT NULL,
  `storage_key` VARCHAR(500) NOT NULL,
  `file_url` VARCHAR(500) NOT NULL,
  `size_bytes` INT NOT NULL,
  `edited_by_id` VARCHAR(191) NULL,
  `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
  PRIMARY KEY (`id`),
  INDEX `record_document_versions_document_id_created_at_idx` (`document_id`, `created_at`),
  CONSTRAINT `record_document_versions_document_id_fkey` FOREIGN KEY (`document_id`) REFERENCES `record_documents` (`id`) ON DELETE CASCADE ON UPDATE CASCADE
);
