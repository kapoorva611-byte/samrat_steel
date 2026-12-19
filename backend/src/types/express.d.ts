export {};

declare global {
  namespace Express {
    interface Request {
      user?: {
        id: number;
        name: string;
        role: string;
        permissions: string[];
        mustChangePassword: boolean;
      };
    }
  }
}
