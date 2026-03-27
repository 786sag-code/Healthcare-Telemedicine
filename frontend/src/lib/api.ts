import axios from "axios";

export const api = axios.create({
  baseURL: import.meta.env.VITE_API_URL ?? "http://localhost:4000/api",
});

export type AuthUser = {
  id: string;
  email: string;
  fullName: string;
  role: "PATIENT" | "DOCTOR" | "ADMIN" | "CLINIC_MANAGER";
  clinicId: string | null;
};

export function setToken(token: string | null) {
  if (token) api.defaults.headers.common.Authorization = `Bearer ${token}`;
  else delete api.defaults.headers.common.Authorization;
}
