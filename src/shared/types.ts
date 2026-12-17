export interface TreeFolder {
  name: string;
  /** Full R2 prefix ending with "/" */
  path: string;
}

export interface TreeFile {
  name: string;
  /** Full R2 key */
  path: string;
  size: number;
}

export interface TreeResponse {
  prefix: string;
  folders: TreeFolder[];
  files: TreeFile[];
  truncated: boolean;
}

export interface MeResponse {
  authenticated: boolean;
  username?: string;
  role?: 'owner';
}

export interface LoginResponse {
  ok: true;
  username: string;
}

export interface LogoutResponse {
  ok: true;
}

export interface ApiError {
  error: string;
}
