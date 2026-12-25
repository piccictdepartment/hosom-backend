ALTER TABLE `record_documents` DROP FOREIGN KEY `record_documents_record_id_fkey`;
ALTER TABLE `record_documents`
  MODIFY `record_id` VARCHAR(36) NULL,
  ADD COLUMN `source_title` VARCHAR(255) NULL,
  ADD CONSTRAINT `record_documents_record_id_fkey` FOREIGN KEY (`record_id`) REFERENCES `records` (`id`) ON DELETE SET NULL ON UPDATE CASCADE;
