import instance from './request'

export interface UserInfo {
  userid: number
  username: string
  userpris: string[]
}

interface LoginResult {
  code: number
  success: boolean
  message: string
  data?: { userid: number; username: string; userpris: string[] }
}

/** 登录（调用 /login_json，经反向代理同源请求，设置 session cookie） */
export async function login(username: string, password: string, remember = false): Promise<LoginResult> {
  const form = new URLSearchParams()
  form.append('username', username)
  form.append('password', password)
  if (remember) form.append('remember', '1')
  const resp = await instance.post<LoginResult>('/login_json', form, {
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' }
  })
  return resp.data
}

/** 登出 */
export async function logout(): Promise<{ code: number; success: boolean }> {
  const resp = await instance.post('/logout_json', {})
  return resp.data
}

/** 管理员会话来自本地配置，连接故障时不查询业务库的用户列表。 */
export async function sessionInfo() {
  // 路由守卫自行处理未登录跳转，避免在守卫内再次发起导航。
  const form = new URLSearchParams({ cmd: 'version', data: '{}' })
  const response = await instance.post<{ code: number; can_view_alerts?: boolean }>(
    `/do?random=${Math.random()}`, form, { timeout: 10000 }
  )
  return { code: response.data.code, admin: response.data.can_view_alerts === true }
}

export async function checkAuth(): Promise<boolean> {
  try {
    return (await sessionInfo()).code === 0
  } catch {
    return false
  }
}
