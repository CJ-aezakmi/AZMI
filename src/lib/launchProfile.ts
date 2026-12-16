// src/lib/launchProfile.ts — УЛУЧШЕННАЯ ВЕРСИЯ С РАСШИРЕННЫМ АНТИДЕТЕКТОМ
import { invoke } from '@tauri-apps/api/core';
import type { Profile, LaunchConfig, SavedCard } from '@/types';
import { checkProxy, localeForCountry, type ProxyCheckResult } from './proxyCheck';
import { hasCap } from './caps';

/**
 * Загрузка сохранённых карт из localStorage (чеклист → инструменты)
 */
function loadSavedCards(): SavedCard[] | undefined {
  try {
    const raw = localStorage.getItem('aezakmi_saved_cards');
    if (!raw) return undefined;
    const cards = JSON.parse(raw) as SavedCard[];
    return cards.length > 0 ? cards : undefined;
  } catch {
    return undefined;
  }
}

/**
 * Генерация User-Agent на основе ОС и типа браузера.
 * Номер версии здесь условный: лаунчер подставляет версию установленного Camoufox.
 */
function generateUserAgent(profile: Profile): string {
  const firefoxUAs: Record<string, string> = {
    firefox_win: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:135.0) Gecko/20100101 Firefox/135.0',
    firefox_mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:135.0) Gecko/20100101 Firefox/135.0',
    firefox_linux: 'Mozilla/5.0 (X11; Linux x86_64; rv:135.0) Gecko/20100101 Firefox/135.0',
    // Legacy Chrome/Safari values from old profiles → map to Firefox equivalents
    chrome_win: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:135.0) Gecko/20100101 Firefox/135.0',
    chrome_mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:135.0) Gecko/20100101 Firefox/135.0',
    safari_mac: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:135.0) Gecko/20100101 Firefox/135.0',
    // OS-based fallbacks
    windows: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:135.0) Gecko/20100101 Firefox/135.0',
    macos: 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10.15; rv:135.0) Gecko/20100101 Firefox/135.0',
    linux: 'Mozilla/5.0 (X11; Linux x86_64; rv:135.0) Gecko/20100101 Firefox/135.0',
  };

  // If specific UA preset selected from dropdown
  if (profile.userAgent && profile.userAgent !== 'auto') {
    // Map dropdown values (firefox_win, etc.) to real UA strings
    if (firefoxUAs[profile.userAgent]) {
      return firefoxUAs[profile.userAgent];
    }
    // If it's already a full UA string (custom), return as-is
    if (profile.userAgent.startsWith('Mozilla/')) {
      return profile.userAgent;
    }
  }

  // Auto mode: pick Firefox UA based on OS setting
  const osKey = (profile.os || 'windows').toLowerCase();
  return firefoxUAs[osKey] || firefoxUAs.windows;
}

/**
 * Запуск профиля с расширенным антидетектом
 */
export async function launchProfile(profile: Profile) {
  try {
    // Директория профиля — ПОСТОЯННАЯ для каждого profile.id
    // (чтобы cookies, localStorage и история сохранялись между сессиями)
    // ВАЖНО: НЕ добавляем timestamp — иначе каждый запуск = новый профиль
    const profileDir = `aezakmi-profile-${profile.id}`;

    // Генерируем или используем существующий User-Agent
    const userAgent = generateUserAgent(profile);

    // Формируем данные прокси
    let proxyData = undefined;
    // Гео выходного IP: язык, часовой пояс, WebRTC и геолокация подгоняются под него,
    // иначе профиль с московской таймзоной и немецким IP — готовый повод для капчи.
    let proxyGeo: ProxyCheckResult | null = null;
    if (profile.proxy?.enabled && profile.proxy.host && profile.proxy.port) {
      const proxyHost = profile.proxy.host.trim();
      const proxyPort = String(profile.proxy.port).trim();
      const proxyType = profile.proxy.type || 'http';

      const username = (profile.proxy.username || profile.proxy.login || '').trim();
      const password = (profile.proxy.password || '').trim();

      proxyData = {
        server: `${proxyType}://${proxyHost}:${proxyPort}`,
        username: username || undefined,
        password: password || undefined,
      };

      proxyGeo = await checkProxy({ type: proxyType, host: proxyHost, port: proxyPort, username, password }, { force: true });
      if (!proxyGeo.ok) {
        throw new Error(`proxy: ${proxyGeo.error || 'прокси не отвечает'}`);
      }
    }

    // Формируем экран
    const screen = {
      width: profile.screenWidth || 1920,
      height: profile.screenHeight || 1080,
    };

    // Формируем конфигурацию антидетекта
    const antidetectConfig = {
      // Базовые флаги — для совместимости с типом Antidetect
      canvasNoise: profile.antidetect.canvasNoise,
      webglNoise: profile.antidetect.webglNoise,
      audioNoise: profile.antidetect.audioNoise,
      blockWebRTC: profile.antidetect.blockWebRTC,
      spoofGeolocation: profile.antidetect.spoofGeolocation,
      canvas: {
        noise: profile.antidetect.canvasNoise,
        noiseLevel: profile.antidetect.canvas?.noiseLevel || 0.1,
      },
      webgl: {
        noise: profile.antidetect.webglNoise,
        vendor: profile.antidetect.webgl?.vendor || 'Intel Inc.',
        renderer: profile.antidetect.webgl?.renderer || 'Intel Iris OpenGL Engine',
      },
      audio: {
        noise: profile.antidetect.audioNoise,
        contextNoise: profile.antidetect.audio?.contextNoise || 0.001,
      },
      webrtc: {
        block: profile.antidetect.blockWebRTC,
        replacePublicIP: profile.antidetect.webrtc?.replacePublicIP ?? true,
        replaceLocalIP: profile.antidetect.webrtc?.replaceLocalIP ?? true,
      },
      fonts: profile.antidetect.fonts || {},
      // Дополнительные параметры (число ядер без явного значения выбирает и запоминает лаунчер)
      hardwareConcurrency: profile.antidetect.hardwareConcurrency || undefined,
      deviceMemory: profile.antidetect.deviceMemory || 8,
      hideAutomation: profile.antidetect.hideAutomation ?? true,
      spoofPlugins: profile.antidetect.spoofPlugins ?? true,
      spoofBattery: profile.antidetect.spoofBattery ?? true,
    };

    // Формируем данные мобильной эмуляции
    const mobileEmulationData = profile.mobileEmulation?.enabled ? {
      enabled: true,
      deviceName: profile.mobileEmulation.deviceName,
      width: profile.mobileEmulation.width,
      height: profile.mobileEmulation.height,
      deviceScaleFactor: profile.mobileEmulation.deviceScaleFactor,
      isMobile: profile.mobileEmulation.isMobile ?? true,
      hasTouch: profile.mobileEmulation.hasTouch ?? true,
      userAgent: profile.mobileEmulation.userAgent,
    } : undefined;

    // Формируем полную конфигурацию для лаунчера
    const launchConfig: LaunchConfig = {
      profileDir,
      browserType: profile.browserEngine || 'camoufox',
      userAgent,
      screen,
      proxy: proxyData,
      url: profile.homepage || 'https://www.google.com', // Домашняя страница или Google по умолчанию
      antidetect: antidetectConfig,
      os: profile.os || 'windows',
      mobileEmulation: mobileEmulationData,
      // С прокси язык и часовой пояс берутся по выходному IP (в форме профиля они помечены «автоопределение»)
      locale: proxyGeo?.ok && proxyGeo.countryCode
        ? localeForCountry(proxyGeo.countryCode, profile.language || 'en-US')
        : (profile.language || 'ru-RU'),
      timezoneId: proxyGeo?.ok && proxyGeo.timezone ? proxyGeo.timezone : (profile.timezone || 'Europe/Moscow'),
      autoDetectLocale: !!proxyData,
      proxyExitIp: proxyGeo?.ok ? proxyGeo.ip : undefined,
      proxyGeo: proxyGeo?.ok ? { lat: proxyGeo.lat, lon: proxyGeo.lon, countryCode: proxyGeo.countryCode, city: proxyGeo.city } : undefined,
      cookies: profile.cookies, // Импортированные cookies
      savedCards: hasCap('cards') ? loadSavedCards() : undefined, // Карты из инструментов для автозаполнения (PROFESSIONAL+)
    };

    // Конвертируем в JSON и base64 для передачи через Rust
    const payload = JSON.stringify(launchConfig);

    // Вызываем Rust команду для запуска браузера через Playwright лаунчер
    await invoke('open_profile', {
      appPath: 'playwright', // Unified launcher: multi-engine + mobile fingerprints
      args: payload,
    });

    return {
      success: true,
      profileDir,
      message: `Профиль "${profile.name}" запущен`,
    };

  } catch (err: any) {
    // Детальная обработка ошибок
    let errorMessage = 'Неизвестная ошибка';

    if (err.message?.startsWith('proxy:')) {
      errorMessage = `Прокси не отвечает — профиль не запущен, чтобы не раскрыть реальный IP. ${err.message.slice(6).trim()}`;
    } else if (err.message?.includes('proxy')) {
      errorMessage = 'Ошибка подключения к прокси. Проверьте настройки прокси.';
    } else if (err.message?.includes('timeout')) {
      errorMessage = 'Превышено время ожидания запуска браузера.';
    } else if (err.message?.includes('executable')) {
      errorMessage = 'Браузер не найден. Переустановите компоненты.';
    } else {
      errorMessage = err.message || 'Не удалось запустить профиль';
    }

    throw new Error(errorMessage);
  }
}