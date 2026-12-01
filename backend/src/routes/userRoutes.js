import express from "express";
import { deleteAccount, getMe, getUsers, updateProfile } from "../controllers/userController.js";
import { authenticate } from "../middleware/authMiddleware.js";
import { loginLimiter } from "../middleware/rateLimit.js";

const router = express.Router();

router.get("/", authenticate, getUsers);
router.get("/me", authenticate, getMe);
router.put("/profile", authenticate, updateProfile);
// Shares the failed-login budget so the password check can't be brute-forced.
router.delete("/me", loginLimiter, authenticate, deleteAccount);

export default router;
