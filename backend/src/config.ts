import { z } from 'zod'

const Env = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  PORT: z.coerce.number().default(3000),
  DATABASE_URL: z.string().url(),
  JWT_SECRET: z.string().min(32, 'JWT_SECRET must be at least 32 characters'),
  ACCESS_TOKEN_TTL: z.string().default('15m'),
  REFRESH_TOKEN_DAYS: z.coerce.number().default(7),
  UPLOAD_DIR: z.string().default('./uploads'),
  LOGIN_RATE_LIMIT: z.coerce.number().default(10), // login/OTP attempts per IP per minute
  // File storage: local disk in development, S3 on AWS
  STORAGE_DRIVER: z.enum(['local', 's3']).default('local'),
  AWS_REGION: z.string().default('ap-southeast-2'),
  S3_MEDIA_BUCKET: z.string().optional(), // photos & videos
  S3_DOCUMENTS_BUCKET: z.string().optional(), // bills, LOA copies
  // Shared secret CloudFront adds to /api requests; requests without it are refused
  ORIGIN_SECRET: z.string().optional(),
  // Show the login OTP on screen (no SMS gateway yet). Defaults to on outside production.
  SHOW_DEV_OTP: z.enum(['true', 'false']).optional(),
}).refine((e) => e.STORAGE_DRIVER === 'local' || (e.S3_MEDIA_BUCKET && e.S3_DOCUMENTS_BUCKET), {
  message: 'S3_MEDIA_BUCKET and S3_DOCUMENTS_BUCKET are required when STORAGE_DRIVER=s3',
})

export const config = Env.parse(process.env)
export const isDev = config.NODE_ENV !== 'production'
export const showDevOtp = config.SHOW_DEV_OTP ? config.SHOW_DEV_OTP === 'true' : isDev
