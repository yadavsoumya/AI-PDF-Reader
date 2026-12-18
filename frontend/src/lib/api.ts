import axios from 'axios';
import { supabase } from './supabase';

const baseURL =
  import.meta.env.VITE_API_BASE_URL?.trim() || 'http://localhost:8000';

export const api = axios.create({
  baseURL,
});

api.interceptors.request.use(async (config) => {
  if (config.data instanceof FormData && config.headers) {
    delete config.headers['Content-Type'];
  }

  if (!supabase) {
    return config;
  }

  const { data } = await supabase.auth.getSession();
  const accessToken = data.session?.access_token;

  if (accessToken && config.headers) {
    config.headers.Authorization = `Bearer ${accessToken}`;
  }

  return config;
});

export default api;
