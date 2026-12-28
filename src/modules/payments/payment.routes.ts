
import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { authorize } from "../../middleware/authorize.js";
import { validate } from "../../middleware/validate.js";
import { feeController } from "./fee.controller.js";
import { uploadDocumentFile } from "../../middleware/upload.js";
import {
  createBulkStudentFeeSchema,
  approveFeePaymentSchema,
  rejectFeePaymentSchema,
  submitStudentPaymentSchema,
  createFeePaymentSchema,
  createFeeStructureSchema,
  feeStructureIdSchema,
  generateFeeAccountsSchema,
  listFeeAccountsSchema,
  listFeePaymentsSchema,
  listFeeStructuresSchema,
  updateFeeStructureSchema,
} from "./fee.validation.js";

export const paymentRouter = Router();

paymentRouter.get(
  "/my-fee-accounts",
  authenticate,
  authorize("STUDENT"),
  feeController.listMyAccounts,
);

// Student pays by bank / Airtel Money / TNM Mpamba and uploads proof for Finance to verify.
paymentRouter.post(
  "/my-fee-accounts/:id/payments",
  authenticate,
  authorize("STUDENT"),
  uploadDocumentFile("file"),
  validate(submitStudentPaymentSchema),
  feeController.submitStudentPayment,
);

// All fee-management operations are restricted to Finance officers.
paymentRouter.use(authenticate, authorize("FINANCE"));

// Academic periods
paymentRouter.get(
  "/academic-periods",
  feeController.listAcademicPeriods,
);

// Fee structures
paymentRouter.get(
  "/fee-structures",
  validate(listFeeStructuresSchema),
  feeController.list,
);

paymentRouter.get(
  "/fee-structures/:id",
  validate(feeStructureIdSchema),
  feeController.getById,
);

paymentRouter.post(
  "/fee-structures",
  validate(createFeeStructureSchema),
  feeController.create,
);

paymentRouter.post(
  "/fee-structures/bulk-students",
  validate(createBulkStudentFeeSchema),
  feeController.createForStudents,
);

paymentRouter.patch(
  "/fee-structures/:id",
  validate(updateFeeStructureSchema),
  feeController.update,
);

paymentRouter.post(
  "/fee-structures/:id/generate-accounts",
  validate(generateFeeAccountsSchema),
  feeController.generateAccounts,
);

paymentRouter.delete(
  "/fee-structures/:id",
  validate(feeStructureIdSchema),
  feeController.remove,
);

// Student fee accounts
paymentRouter.get(
  "/fee-accounts",
  validate(listFeeAccountsSchema),
  feeController.listAccounts,
);

// Fee payments
paymentRouter.get(
  "/",
  validate(listFeePaymentsSchema),
  feeController.listPayments,
);

paymentRouter.post(
  "/:paymentId/approve",
  validate(approveFeePaymentSchema),
  feeController.approveStudentPayment,
);

paymentRouter.post(
  "/:paymentId/reject",
  validate(rejectFeePaymentSchema),
  feeController.rejectStudentPayment,
);

paymentRouter.post(
  "/fee-accounts/:id/payments",
  validate(createFeePaymentSchema),
  feeController.recordPayment,
);
