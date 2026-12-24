/** Is this error only that the assistant has no service yet (backend/app/services/assistant.py)? */
export const needsSetup = (error: string): boolean => /还没有(设置|选模型)/.test(error);
