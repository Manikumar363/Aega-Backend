import express from 'express';
import { getCdpCourses, getIcefCoursesProxy } from '../controllers/cdpController.js';
import {
  enrollCourse,
  getMyEnrolledCourses,
  getCourseProgress,
  updateCourseProgress,
  getCourseProgressStats,
  updateCourseSchedule
} from '../controllers/courseEnrollmentController.js';
import { requireAuth } from '../middleware/auth.js';

const router = express.Router();

// Get ICEF courses proxy (public)
router.get('/icef', getIcefCoursesProxy);

// List all available courses (public for all users)
router.get('/', getCdpCourses);

// Enroll in a course
router.post('/:courseId/enroll', requireAuth, enrollCourse);

// Get all enrolled courses for authenticated user
router.get('/me/enrolled', requireAuth, getMyEnrolledCourses);

// Get course progress statistics
router.get('/me/stats', requireAuth, getCourseProgressStats);

// Get specific course progress
router.get('/progress/:progressId', requireAuth, getCourseProgress);

// Update course progress with certificate
router.put('/progress/:progressId', requireAuth, updateCourseProgress);

// Update course schedule (startDate & notes)
router.put('/progress/:progressId/schedule', requireAuth, updateCourseSchedule);

export default router;
