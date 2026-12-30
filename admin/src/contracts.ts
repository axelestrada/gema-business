import { z } from 'zod'

const business = z.object({
	id: z.uuid(),
	name: z.string(),
	owner: z.string(),
	plan: z.string(),
	status: z.string(),
	state: z.string(),
	deviceLimit: z.number(),
	expiresAt: z.string().nullable(),
	users: z.number(),
	categories: z.number(),
	devices: z.number(),
})
export type Business = z.infer<typeof business>
export const overview = z.object({
	operator: z.string(),
	totals: z.object({
		businesses: z.number(),
		accounts: z.number(),
		licensed: z.number(),
	}),
	businesses: z.array(business),
	accounts: z.array(
		z.object({
			id: z.uuid(),
			displayName: z.string(),
			email: z.string(),
			suspended: z.boolean(),
		}),
	),
	audit: z.array(
		z.object({
			id: z.union([z.string(), z.number()]),
			email: z.string(),
			action: z.string(),
			business: z.string().nullable(),
			createdAt: z.string(),
		}),
	),
})
export const detail = z.object({
	team: z.array(
		z.object({
			membershipId: z.uuid(),
			email: z.string(),
			roleKey: z.string(),
			status: z.string(),
		}),
	),
	devices: z.array(
		z.object({
			id: z.uuid(),
			platform: z.string(),
			label: z.string(),
			revokedAt: z.string().nullable(),
		}),
	),
})
