-- File storage: one row per uploaded file (S3 bucket). Applied with prisma db push.
CREATE TABLE `stored_files` (
    `id` VARCHAR(36) NOT NULL,
    `storage_key` VARCHAR(500) NOT NULL,
    `driver` VARCHAR(10) NOT NULL,
    `bucket` VARCHAR(120) NULL,
    `object_key` VARCHAR(600) NOT NULL,
    `object_url` VARCHAR(1000) NOT NULL,
    `download_url` VARCHAR(600) NOT NULL,
    `category` VARCHAR(40) NOT NULL,
    `original_name` VARCHAR(255) NOT NULL,
    `mime_type` VARCHAR(120) NOT NULL,
    `size_bytes` INTEGER NOT NULL,
    `checksum` VARCHAR(64) NULL,
    `status` ENUM('ACTIVE', 'DELETED') NOT NULL DEFAULT 'ACTIVE',
    `uploaded_by_id` VARCHAR(191) NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `deleted_at` DATETIME(3) NULL,

    UNIQUE INDEX `stored_files_storage_key_key`(`storage_key`),
    INDEX `stored_files_category_status_created_at_idx`(`category`, `status`, `created_at`),
    INDEX `stored_files_uploaded_by_id_created_at_idx`(`uploaded_by_id`, `created_at`),
    INDEX `stored_files_status_created_at_idx`(`status`, `created_at`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

ALTER TABLE `stored_files` ADD CONSTRAINT `stored_files_uploaded_by_id_fkey` FOREIGN KEY (`uploaded_by_id`) REFERENCES `users`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

