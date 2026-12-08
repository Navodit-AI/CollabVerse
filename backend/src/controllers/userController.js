import bcrypt from "bcryptjs";
import prisma from "../utils/prisma.js";
import { cleanSkills } from "../utils/validate.js";

const ALLOWED_ROLES = ["User", "Developer", "Designer", "Manager"];

// ✅ GET USERS (Find Peers)
export const getUsers = async (req, res) => {
    try {
        let { page = 1, limit = 10, search = "", role, skill } = req.query;
        page = Math.max(1, parseInt(page) || 1);
        limit = Math.max(1, Math.min(50, parseInt(limit) || 10));

        const where = {
            AND: []
        };

        if (search) {
            where.AND.push({
                OR: [
                    { name: { contains: search, mode: "insensitive" } },
                    { skills: { has: search } }
                ]
            });
        }

        if (role && role !== "All") where.AND.push({ role: { equals: role } });

        // Very basic array filtering for now since Prisma Mongo array filtering can be tricky
        if (skill) {
            where.AND.push({ skills: { has: skill } });
        }

        const [users, total] = await Promise.all([
            prisma.user.findMany({
                where,
                select: {
                    id: true,
                    name: true,
                    role: true,
                    skills: true,
                    createdAt: true
                },
                skip: (page - 1) * limit,
                take: limit,
                orderBy: { createdAt: "desc" }
            }),
            prisma.user.count({ where })
        ]);

        res.json({
            data: users,
            meta: {
                total,
                page,
                limit,
                totalPages: Math.max(1, Math.ceil(total / limit))
            }
        });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Failed to fetch users" });
    }
};

// ✅ GET CURRENT USER (lets the frontend refresh its stored copy)
export const getMe = async (req, res) => {
    try {
        const user = await prisma.user.findUnique({
            where: { id: req.user.id },
            select: { id: true, name: true, email: true, role: true, skills: true }
        });
        if (!user) return res.status(404).json({ message: "User not found" });
        res.json(user);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Failed to load profile" });
    }
};

// ✅ UPDATE PROFILE
export const updateProfile = async (req, res) => {
    try {
        const userId = req.user.id;
        const { role, skills } = req.body;

        const data = {};
        if (role !== undefined) {
            if (!ALLOWED_ROLES.includes(role)) {
                return res.status(400).json({ message: `Role must be one of: ${ALLOWED_ROLES.join(", ")}` });
            }
            data.role = role;
        }
        if (skills !== undefined) {
            const { skills: cleaned, error } = cleanSkills(skills);
            if (error) return res.status(400).json({ message: error });
            data.skills = cleaned;
        }

        const updatedUser = await prisma.user.update({
            where: { id: userId },
            data,
            select: { id: true, name: true, email: true, role: true, skills: true }
        });

        res.json(updatedUser);
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Failed to update profile" });
    }
};

// DELETE /api/users/me  { password } -> removes the account and everything it owns.
// Wrong password is 403 (not 401) so the client doesn't treat it as an expired session.
export const deleteAccount = async (req, res) => {
    try {
        const userId = req.user.id;
        const { password } = req.body ?? {};
        if (typeof password !== "string" || !password) {
            return res.status(400).json({ message: "Enter your password to confirm" });
        }

        const user = await prisma.user.findUnique({ where: { id: userId }, select: { password: true } });
        if (!user) return res.status(404).json({ message: "User not found" });
        if (!(await bcrypt.compare(password, user.password))) {
            return res.status(403).json({ message: "That password isn't right" });
        }

        // MongoDB doesn't cascade, so remove everything that points at the user or their projects.
        const ownPosts = await prisma.post.findMany({ where: { authorId: userId }, select: { id: true } });
        const postIds = ownPosts.map((p) => p.id);
        const touchesUser = (field) => ({ OR: [{ [field]: userId }, { postId: { in: postIds } }] });

        await prisma.$transaction([
            prisma.comment.deleteMany({ where: touchesUser("authorId") }),
            prisma.like.deleteMany({ where: touchesUser("authorId") }),
            prisma.joinRequest.deleteMany({ where: touchesUser("userId") }),
            prisma.post.deleteMany({ where: { authorId: userId } }),
            prisma.user.delete({ where: { id: userId } }),
        ]);

        res.json({ message: "Account deleted" });
    } catch (error) {
        console.error(error);
        res.status(500).json({ message: "Failed to delete account" });
    }
};
