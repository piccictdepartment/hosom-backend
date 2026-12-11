-- AlterTable
ALTER TABLE `academic_periods` ADD COLUMN `academic_year_id` VARCHAR(191) NULL;

-- AlterTable
ALTER TABLE `academic_years` ADD COLUMN `auto_start` BOOLEAN NOT NULL DEFAULT true,
    ADD COLUMN `closed_at` DATETIME(3) NULL,
    ADD COLUMN `started_at` DATETIME(3) NULL;

-- CreateTable
CREATE TABLE `academic_year_classes` (
    `id` VARCHAR(191) NOT NULL,
    `academic_year_id` VARCHAR(191) NOT NULL,
    `year_program_id` VARCHAR(191) NOT NULL,
    `course_id` VARCHAR(191) NOT NULL,
    `term_id` VARCHAR(191) NOT NULL,
    `year_of_study` INTEGER NULL,
    `notes` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `academic_year_classes_academic_year_id_idx`(`academic_year_id`),
    INDEX `academic_year_classes_course_id_idx`(`course_id`),
    INDEX `academic_year_classes_term_id_idx`(`term_id`),
    UNIQUE INDEX `academic_year_classes_year_program_id_course_id_key`(`year_program_id`, `course_id`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- CreateIndex
CREATE INDEX `academic_periods_academic_year_id_idx` ON `academic_periods`(`academic_year_id`);

-- AddForeignKey
ALTER TABLE `academic_periods` ADD CONSTRAINT `academic_periods_academic_year_id_fkey` FOREIGN KEY (`academic_year_id`) REFERENCES `academic_years`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `academic_year_classes` ADD CONSTRAINT `academic_year_classes_academic_year_id_fkey` FOREIGN KEY (`academic_year_id`) REFERENCES `academic_years`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `academic_year_classes` ADD CONSTRAINT `academic_year_classes_year_program_id_fkey` FOREIGN KEY (`year_program_id`) REFERENCES `academic_year_programs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `academic_year_classes` ADD CONSTRAINT `academic_year_classes_course_id_fkey` FOREIGN KEY (`course_id`) REFERENCES `courses`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE `academic_year_classes` ADD CONSTRAINT `academic_year_classes_term_id_fkey` FOREIGN KEY (`term_id`) REFERENCES `academic_periods`(`id`) ON DELETE RESTRICT ON UPDATE CASCADE;

