// Único lugar do front que lê import.meta.env (regra G5).
// Padrão: '' = mesma origem. O Vite da cópia faz proxy de /api para a API da mesma cópia.
export const API_BASE_URL: string = import.meta.env.VITE_API_URL || ''
