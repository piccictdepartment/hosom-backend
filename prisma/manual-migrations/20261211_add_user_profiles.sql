-- Add profile data without changing existing user records.
ALTER TABLE `users`
  ADD COLUMN `job_title` VARCHAR(120) NULL,
  ADD COLUMN `department` VARCHAR(120) NULL,
  ADD COLUMN `office_location` VARCHAR(180) NULL,
  ADD COLUMN `bio` TEXT NULL,
  ADD COLUMN `profile_details` JSON NULL,
  ADD COLUMN `profile_image_storage_key` VARCHAR(500) NULL,
  ADD COLUMN `profile_image_name` VARCHAR(255) NULL,
  ADD COLUMN `profile_image_mime_type` VARCHAR(120) NULL;
