import { Router } from "express";
import { authenticate } from "../../middleware/authenticate.js";
import { mailerController } from "./mailer.controller.js";

export const mailerRouter = Router();

mailerRouter.use(authenticate);
mailerRouter.get("/contacts", mailerController.getContacts);
mailerRouter.post("/contacts", mailerController.addContact);
mailerRouter.delete("/contacts/:id", mailerController.removeContact);
mailerRouter.get("/messages", mailerController.getMessages);
mailerRouter.post("/messages", mailerController.createMessage);
