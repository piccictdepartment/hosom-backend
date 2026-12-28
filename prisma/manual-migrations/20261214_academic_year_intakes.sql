-- Academic years: programmes now hold intakes (cohorts), and each intake takes its courses semester by semester.

-- CreateTable
CREATE TABLE `academic_year_intakes` (
    `id` VARCHAR(191) NOT NULL,
    `academic_year_id` VARCHAR(191) NOT NULL,
    `year_program_id` VARCHAR(191) NOT NULL,
    `intake_id` VARCHAR(36) NULL,
    `name` VARCHAR(120) NOT NULL,
    `notes` TEXT NULL,
    `created_at` DATETIME(3) NOT NULL DEFAULT CURRENT_TIMESTAMP(3),
    `updated_at` DATETIME(3) NOT NULL,

    INDEX `academic_year_intakes_academic_year_id_idx`(`academic_year_id`),
    INDEX `academic_year_intakes_intake_id_idx`(`intake_id`),
    UNIQUE INDEX `academic_year_intakes_year_program_id_name_key`(`year_program_id`, `name`),
    PRIMARY KEY (`id`)
) DEFAULT CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;

-- AlterTable
ALTER TABLE `academic_year_classes` ADD COLUMN `year_intake_id` VARCHAR(191) NULL;

-- The same course can now be taught to several intakes of a programme.
CREATE UNIQUE INDEX `academic_year_classes_year_program_id_year_intake_id_course__key`
    ON `academic_year_classes`(`year_program_id`, `year_intake_id`, `course_id`);
DROP INDEX `academic_year_classes_year_program_id_course_id_key` ON `academic_year_classes`;
CREATE INDEX `academic_year_classes_year_intake_id_idx` ON `academic_year_classes`(`year_intake_id`);

-- AddForeignKey
ALTER TABLE `academic_year_intakes` ADD CONSTRAINT `academic_year_intakes_academic_year_id_fkey` FOREIGN KEY (`academic_year_id`) REFERENCES `academic_years`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `academic_year_intakes` ADD CONSTRAINT `academic_year_intakes_year_program_id_fkey` FOREIGN KEY (`year_program_id`) REFERENCES `academic_year_programs`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE `academic_year_intakes` ADD CONSTRAINT `academic_year_intakes_intake_id_fkey` FOREIGN KEY (`intake_id`) REFERENCES `intakes`(`id`) ON DELETE SET NULL ON UPDATE CASCADE;
ALTER TABLE `academic_year_classes` ADD CONSTRAINT `academic_year_classes_year_intake_id_fkey` FOREIGN KEY (`year_intake_id`) REFERENCES `academic_year_intakes`(`id`) ON DELETE CASCADE ON UPDATE CASCADE;
