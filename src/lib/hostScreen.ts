// Реальное разрешение монитора этого ПК — для значения по умолчанию в профиле.
// Tauri отдаёт физические пиксели монитора; запасной путь — screen.* × devicePixelRatio.
import { currentMonitor } from '@tauri-apps/api/window';

export interface HostScreen {
  width: number;
  height: number;
}

let cached: HostScreen | null = null;

export async function getHostScreen(): Promise<HostScreen> {
  if (cached) return cached;
  try {
    const monitor = await currentMonitor();
    if (monitor?.size?.width && monitor?.size?.height) {
      cached = { width: monitor.size.width, height: monitor.size.height };
      return cached;
    }
  } catch {
    /* нет доступа к окну (например, тесты) */
  }
  const dpr = window.devicePixelRatio || 1;
  cached = { width: Math.round(window.screen.width * dpr), height: Math.round(window.screen.height * dpr) };
  return cached;
}
