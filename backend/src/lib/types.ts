export type Role = 'AGENCY' | 'ENGINEER' | 'OFFICER' | 'ADMIN'

/** The account's office. At most one id is set; none = whole company (HQ / admin). */
export interface Office {
  circleId: number | null
  divisionId: number | null
  subdivisionId: number | null
  sectionId: number | null
}

export interface AuthUser extends Office {
  id: string
  role: Role
  name: string
  agencyId: string | null
}

declare module '@fastify/jwt' {
  interface FastifyJWT {
    payload: ({ sub: string; role: Role; name: string; agencyId: string | null; typ: 'access' } & Office) | { mid: string; typ: 'media' }
    user: AuthUser
  }
}
