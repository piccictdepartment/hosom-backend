-- Material previews: thumbnail image in the bucket, video length and PDF page count.
ALTER TABLE `learning_materials` ADD COLUMN `duration_seconds` INTEGER NULL,
    ADD COLUMN `page_count` INTEGER NULL,
    ADD COLUMN `thumbnail_key` VARCHAR(500) NULL;

