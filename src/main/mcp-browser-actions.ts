import { RpcError } from '../shared/rpc-error';
import { redactText } from '../shared/redaction';
import type { BridgeConfig } from './mcp-bridge';

/** Executes one task-scoped browser RPC method against the live BrowserManager. */
export async function runBrowserAction(config: BridgeConfig, method: string, p: Record<string, unknown>, signal: AbortSignal): Promise<unknown> {
  const { browser, profiles, tasks } = config;
  const taskId = String(p.taskId || '');
  const taskObj = taskId ? tasks.getTask(taskId) : null;
  const isReadOnly = Boolean(
    taskObj?.readOnly ||
    (taskObj ? profiles.isReadOnly(taskObj.profileId) : profiles.isReadOnly(profiles.activeProfileId))
  );
  const isMutatingMouseMove = method === 'automation.mouseMove' && (
    Boolean(p.draw) ||
    (Array.isArray(p.strokes) && p.strokes.length > 0) ||
    (typeof p.button === 'string' && p.button !== 'none')
  );
  const MUTATING_METHODS = new Set([
    'automation.click',
    'automation.type',
    'automation.selectOption',
    'automation.check',
    'automation.fillForm',
    'automation.pressKey',
    'automation.act',
    'automation.uploadFile',
    'automation.evaluate',
    'automation.addInitScript',
    'automation.dragAndDrop',
    'automation.drawPath',
    'cookies.set',
    'storage.set',
  ]);
  if (isReadOnly && (MUTATING_METHODS.has(method) || isMutatingMouseMove)) {
    throw new RpcError(
      'PROFILE_READ_ONLY',
      'Profil atau tugas ini dalam mode Hanya-Baca (readOnly). Aksi klik, ketik, gambar, evaluasi skrip, atau modifikasi data diblokir.'
    );
  }
  const taskProfileId = taskObj?.profileId;
  const currentSnap = () => typeof browser.snapshot === 'function' ? browser.snapshot(taskProfileId) : browser.snapshot();
  const tabs = () => currentSnap().tabs.map(tab => ({
    ...tab,
    url: redactText(tab.url),
    error: tab.error ? 'Halaman gagal dimuat.' : null,
    certificateWarning: tab.certificateWarning ? { requestId: tab.certificateWarning.requestId, host: redactText(tab.certificateWarning.host), url: redactText(tab.certificateWarning.url) } : tab.certificateWarning ?? null,
  }));

  const tabId = String(p.tabId || '');
  if (['tabs.close', 'tabs.switch'].includes(method) && !currentSnap().tabs.some(t => t.id === tabId))
    throw new RpcError('TAB_NOT_FOUND', 'Tab tidak ada pada profil tugas.');
  switch (method) {
    case 'profiles.create': {
      const profileId = browser.createProfile(String(p.name), { switchTo: p.switchTo === true });
      return { activeProfileId: profiles.activeProfileId, profileId };
    }
    case 'profiles.duplicate':
      return await browser.duplicateProfile(String(p.profileId), { name: p.name as string | undefined, copyLogin: p.copyLogin as boolean | undefined, switchTo: p.switchTo === true });
    case 'profiles.rename':
      browser.renameProfile(String(p.profileId), String(p.name));
      return { ok: true, profileId: String(p.profileId), name: profiles.requireProfile(String(p.profileId)).name };
    case 'profiles.delete':
      await browser.deleteProfile(String(p.profileId));
      return { ok: true, profileId: String(p.profileId), activeProfileId: profiles.activeProfileId };
    case 'profiles.switch': browser.switchProfile(String(p.profileId)); return { activeProfileId: profiles.activeProfileId };
    case 'tabs.list': return tabs();
    case 'tabs.new':
      browser.newTab(); if (p.url) browser.execute({ action: 'navigate', input: String(p.url) }); return tabs();
    case 'tabs.close': browser.execute({ action: 'close-tab', tabId }); return tabs();
    case 'tabs.switch': browser.execute({ action: 'switch-tab', tabId }); return tabs();
    case 'tabs.navigate': {
      if (p.restoreWindow === true && typeof (browser as any).restoreWindowIfMinimized === 'function') {
        (browser as any).restoreWindowIfMinimized();
      } else if (typeof (browser as any).layout === 'function') {
        (browser as any).layout();
      }
      const targetUrl = String(p.url);
      const resolvedUrl = typeof (browser as any).navigateToUrl === 'function'
        ? await (browser as any).navigateToUrl(targetUrl, signal)
        : (() => { browser.execute({ action: 'navigate', input: targetUrl }); return targetUrl; })();
      if (typeof (browser as any).layout === 'function') {
        (browser as any).layout();
      }
      let layoutStable: boolean | undefined;
      if (p.waitForStable && typeof (browser as any).waitForScrollSettle === 'function') {
        layoutStable = await (browser as any).waitForScrollSettle(
          browser.getActiveWebContents(),
          { timeoutMs: 2500, requireIdleWhenStationary: true },
          signal
        );
      }
      const windowState = typeof (browser as any).getWindowState === 'function'
        ? ((browser as any).getWindowState() as 'normal' | 'minimized' | 'hidden')
        : undefined;
      const viewport = typeof (browser as any).getViewportSize === 'function'
        ? ((browser as any).getViewportSize() as { width: number; height: number })
        : undefined;
      const minHint = windowState === 'minimized'
        ? 'Jendela Hero Browser sedang terminimalkan (viewport virtual dan screenshot tetap aktif di latar belakang; tidak perlu restoreWindow kecuali pengguna ingin melihat jendela).'
        : undefined;
      const snap = currentSnap();
      const activeTab = snap.tabs.find(t => t.id === snap.activeTabId);
      const certWarning = activeTab?.certificateWarning ?? null;
      if (certWarning) {
        return {
          url: redactText(String(resolvedUrl)),
          status: 'certificate_warning',
          certificateWarning: { host: redactText(certWarning.host) },
          ...(windowState && windowState !== 'normal' ? { windowState } : {}),
          ...(viewport ? { viewport } : {}),
          ...(layoutStable !== undefined ? { layoutStable } : {}),
          hint: 'Sertifikat TLS tidak valid. Setujui lewat UI Hero Browser untuk melanjutkan.',
        };
      }
      if (p.expect) {
        const verified = await browser.verifyCondition(browser.getActiveWebContents(), p.expect as any, signal);
        return {
          url: redactText(String(resolvedUrl)),
          status: verified ? 'verified' : 'unverified',
          ...(windowState && windowState !== 'normal' ? { windowState } : {}),
          ...(viewport ? { viewport } : {}),
          ...(layoutStable !== undefined ? { layoutStable } : {}),
          ...(minHint ? { hint: minHint } : {}),
        };
      }
      return {
        url: redactText(String(resolvedUrl)),
        ...(windowState && windowState !== 'normal' ? { windowState } : {}),
        ...(viewport ? { viewport } : {}),
        ...(layoutStable !== undefined ? { layoutStable } : {}),
        ...(minHint ? { hint: minHint } : {}),
      };
    }
    case 'tabs.reload':
      return await browser.reloadTab({
        hard: p.hard as boolean | undefined,
        force: p.force as boolean | undefined,
        clearStorage: p.clearStorage as boolean | undefined,
        saveSnapshot: p.saveSnapshot as boolean | undefined,
      }, signal);
    case 'tabs.back': browser.execute({ action: 'back' }); break;
    case 'tabs.forward': browser.execute({ action: 'forward' }); break;
    case 'automation.observe':
      return await browser.observe({
        maxLength: p.maxLength as number | undefined,
        format: p.format as 'text' | 'json' | 'both' | undefined,
        region: p.region as { x: number; y: number; width: number; height: number } | undefined,
        nearElementId: p.nearElementId as number | undefined,
        nearSelector: p.nearSelector as string | undefined,
        radius: p.radius as number | undefined,
        roles: p.roles as string[] | undefined,
        tags: p.tags as string[] | undefined,
        query: p.query as string | undefined,
        maxElements: p.maxElements as number | undefined,
      });
    case 'browser.setMediaMode':
      return await browser.setMediaMode(p.mode as 'full' | 'no-video' | 'lite', { reload: p.reload as boolean | undefined }, signal);
    case 'automation.readText': {
      const profileNotActive = Boolean(taskProfileId && taskProfileId !== profiles.activeProfileId);
      const forceFetch = profileNotActive && !taskObj?.background;
      const page = await browser.readText({
        url: p.url as string | undefined,
        source: forceFetch ? 'fetch' : (p.source as 'auto' | 'fetch' | 'live' | undefined),
        profileId: taskProfileId,
        maxLength: p.maxLength as number | undefined, mainOnly: p.mainOnly as boolean | undefined, includeLinks: p.includeLinks as boolean | undefined,
      }, signal);
      return { ...page, url: redactText(page.url) };
    }
    case 'automation.click': {
      const hasCoords = p.x !== undefined && p.y !== undefined;
      const hasPartialCoords = (p.x !== undefined) !== (p.y !== undefined);
      const domTargets = Number(Boolean(p.selector)) + Number(Boolean(p.text)) + Number(p.elementId !== undefined);
      if (hasPartialCoords || (!hasCoords && domTargets !== 1) || (hasCoords && domTargets > 1)) {
        throw new RpcError('INVALID_INPUT', 'Berikan tepat satu target klik (elementId, selector, text, atau koordinat x dan y).');
      }
      return (await browser.click({
        elementId: p.elementId as number | undefined,
        selector: p.selector as string | undefined,
        text: p.text as string | undefined,
        x: p.x as number | undefined,
        y: p.y as number | undefined,
        relative: p.relative as boolean | undefined,
        waitForStable: p.waitForStable as boolean | undefined,
        times: p.times as number | undefined,
        repeat: p.repeat as number | undefined,
        delayMs: p.delayMs as number | undefined,
        expect: p.expect as any,
      }, signal)) || { ok: true };
    }
    case 'automation.type':
      if (Number(Boolean(p.selector)) + Number(p.elementId !== undefined) !== 1)
        throw new RpcError('INVALID_INPUT', 'Berikan tepat satu target ketik.');
      return (await browser.type(p.elementId !== undefined ? { elementId: p.elementId as number } : String(p.selector), String(p.text), { clear: Boolean(p.clear), pressEnter: Boolean(p.pressEnter), expect: p.expect as any }, signal)) || { ok: true };
    case 'automation.selectOption':
      if (Number(Boolean(p.selector)) + Number(p.elementId !== undefined) !== 1)
        throw new RpcError('INVALID_INPUT', 'Berikan tepat satu target select.');
      return (await browser.selectOption(
        p.elementId !== undefined ? { elementId: p.elementId as number } : { selector: String(p.selector) },
        { value: p.value as string | undefined, text: p.text as string | undefined, index: p.index as number | undefined, expect: p.expect as any },
        signal
      )) || { ok: true };
    case 'automation.check':
      if (Number(Boolean(p.selector)) + Number(p.elementId !== undefined) !== 1)
        throw new RpcError('INVALID_INPUT', 'Berikan tepat satu target checkbox.');
      return (await browser.setCheckbox(
        p.elementId !== undefined ? { elementId: p.elementId as number } : { selector: String(p.selector) },
        p.checked !== undefined ? Boolean(p.checked) : true,
        { expect: p.expect as any },
        signal
      )) || { ok: true };
    case 'automation.hover':
      if (Number(Boolean(p.selector)) + Number(Boolean(p.text)) + Number(p.elementId !== undefined) !== 1)
        throw new RpcError('INVALID_INPUT', 'Berikan tepat satu target hover.');
      await browser.hover({ elementId: p.elementId as number | undefined, selector: p.selector as string | undefined, text: p.text as string | undefined }, signal);
      break;
    case 'automation.pressKey': await browser.pressKey(String(p.key), signal); break;
    case 'automation.getDOM': return browser.getDOM({ format: p.format as 'text' | 'html' | 'outline' | undefined, maxLength: p.maxLength as number | undefined });
    case 'automation.inspectForm':
      return await browser.inspectForm({
        formSelector: p.formSelector as string | undefined,
        formElementId: p.formElementId as number | undefined,
      });
    case 'automation.fillForm':
      return await browser.fillForm({
        formSelector: p.formSelector as string | undefined,
        formElementId: p.formElementId as number | undefined,
        fields: (p.fields as Record<string, string | number | boolean>) || {},
        submit: p.submit as boolean | undefined,
        validate: p.validate as boolean | undefined,
      }, signal);
    case 'automation.findElement':
      return await browser.findElement({
        query: String(p.query || ''),
        role: p.role as string | undefined,
        tag: p.tag as string | undefined,
        maxResults: p.maxResults as number | undefined,
      });
    case 'automation.getState':
      return await browser.getState();
    case 'automation.extract': return browser.extract(String(p.selector), p.maxItems as number | undefined);
    case 'automation.screenshot':
      return await browser.captureScreenshot({
        elementId: p.elementId as number | undefined,
        selector: p.selector as string | undefined,
        region: p.region as { x: number; y: number; width: number; height: number } | undefined,
        returnFormat: p.returnFormat as 'image' | 'base64' | 'dataUrl' | undefined,
        imageFormat: p.imageFormat as 'png' | 'jpeg' | 'webp' | undefined,
        quality: p.quality as number | undefined,
        maxWidth: p.maxWidth as number | undefined,
        scale: p.scale as number | undefined,
        includeCursor: p.includeCursor as boolean | undefined,
        grid: p.grid as boolean | undefined,
        gridSize: p.gridSize as number | undefined,
        compareWithPrevious: p.compareWithPrevious as boolean | undefined,
      });
    case 'automation.getConsoleLogs':
      return browser.getConsoleLogs({
        level: p.level as 'info' | 'warn' | 'error' | 'debug' | 'all' | undefined,
        limit: p.limit as number | undefined,
        clear: p.clear as boolean | undefined,
      });
    case 'automation.getNetworkActivity':
      return browser.getNetworkActivity({
        filter: p.filter as string | undefined,
        onlyFailed: p.onlyFailed as boolean | undefined,
        limit: p.limit as number | undefined,
      });
    case 'automation.readNetworkRequests':
      return browser.readNetworkRequests({
        urlPattern: p.urlPattern as string | undefined,
        method: p.method as string | undefined,
        resourceType: p.resourceType as string | undefined,
        statusMin: p.statusMin as number | undefined,
        statusMax: p.statusMax as number | undefined,
        onlyFailed: p.onlyFailed as boolean | undefined,
        limit: p.limit as number | undefined,
        includeHeaders: p.includeHeaders as boolean | undefined,
        includeBody: p.includeBody as boolean | undefined,
        maxBodyLength: p.maxBodyLength as number | undefined,
        redactUrls: p.redactUrls as boolean | undefined,
        activeTabOnly: p.activeTabOnly as boolean | undefined,
        clear: p.clear as boolean | undefined,
      });
    case 'automation.addInitScript':
      return await browser.addInitScript({
        script: String(p.script),
        name: p.name as string | undefined,
        urlPattern: p.urlPattern as string | undefined,
        runOnCurrentPage: p.runOnCurrentPage as boolean | undefined,
        profileId: taskProfileId,
      });
    case 'automation.listInitScripts':
      return browser.listInitScripts(taskProfileId);
    case 'automation.removeInitScript':
      return await browser.removeInitScript({
        scriptId: p.scriptId as string | undefined,
        clearAll: p.clearAll as boolean | undefined,
        profileId: taskProfileId,
      });
    case 'automation.saveBinary':
      return await browser.saveBinary({
        url: p.url as string | undefined,
        expression: p.expression as string | undefined,
        requestId: p.requestId as string | undefined,
        filePath: p.filePath as string | undefined,
        fileName: p.fileName as string | undefined,
        headers: p.headers as Record<string, string> | undefined,
        overwrite: p.overwrite as boolean | undefined,
        timeoutMs: p.timeoutMs as number | undefined,
        profileId: taskProfileId,
      }, signal);
    case 'automation.waitFor': {
      const primaryConditions = [p.ms, p.selector, p.text, p.networkIdle, p.layoutStable, p.scrollStable, p.expression].filter(v => v !== undefined && v !== false);
      if (primaryConditions.length === 0) {
        throw new RpcError('INVALID_INPUT', 'Berikan setidaknya satu kondisi tunggu (ms, selector, text, networkIdle, layoutStable, scrollStable, atau expression).');
      }
      if (p.state !== undefined && p.selector === undefined) {
        throw new RpcError('INVALID_INPUT', 'Parameter state hanya berlaku ketika selector ditentukan.');
      }
      return browser.waitFor({
        ms: p.ms as number | undefined,
        selector: p.selector as string | undefined,
        text: p.text as string | undefined,
        state: p.state as 'visible' | 'hidden' | 'attached' | 'detached' | undefined,
        networkIdle: p.networkIdle ? Boolean(p.networkIdle) : undefined,
        layoutStable: p.layoutStable ? Boolean(p.layoutStable) : undefined,
        scrollStable: p.scrollStable ? Boolean(p.scrollStable) : undefined,
        expression: p.expression as string | undefined,
        timeoutMs: p.timeoutMs as number | undefined,
      }, signal);
    }
    case 'automation.extractList': {
      const list = await browser.extractList({
        elementId: p.elementId as number | undefined, selector: p.selector as string | undefined, text: p.text as string | undefined, maxItems: p.maxItems as number | undefined,
      });
      return { ...list, url: redactText(list.url) };
    }
    case 'automation.scroll': {
      const scrolled = await browser.scroll({
        direction: p.direction as 'up' | 'down' | 'top' | 'bottom' | undefined, amount: p.amount as number | undefined,
        elementId: p.elementId as number | undefined, selector: p.selector as string | undefined, text: p.text as string | undefined,
      });
      // url lets the agent notice when the page changed under it (e.g. the human navigated).
      return { ...scrolled, url: redactText(scrolled.url) };
    }
    case 'automation.evaluate': return await browser.evaluateSafe(String(p.script), p.timeoutMs as number | undefined, signal);
    case 'browser.setVisibility': browser.setVisibility(Boolean(p.visible)); break;
    case 'automation.healSelector':
      return await browser.healSelector(
        String(p.selector),
        p.previousTag as string | undefined,
        p.contextSnippet as string | undefined
      );
    case 'automation.detectChallenge': {
      const result = await browser.detectChallenge();
      if (result.detected && p.autoIntervene && taskId) {
        const req = tasks.requestHumanIntervention(taskId, {
          reason: `Tantangan Keamanan (${result.provider || 'CAPTCHA'}) Terdeteksi`,
          message: result.details || 'Tantangan keamanan (CAPTCHA TikTok/Cloudflare/dll) terdeteksi di browser. Silakan selesaikan tantangan di layar browser, lalu klik Lanjutkan.',
        });
        return {
          ...result,
          status: 'human_required',
          taskId: req.taskId,
          resumeToken: req.resumeToken,
        };
      }
      return result;
    }
    case 'automation.uploadFile':
      if (Number(Boolean(p.selector)) + Number(p.elementId !== undefined) !== 1) {
        throw new RpcError('INVALID_INPUT', 'Berikan tepat satu target upload.');
      }
      return await browser.uploadFile(
        { elementId: p.elementId as number | undefined, selector: p.selector as string | undefined },
        p.filePaths as string[]
      );
    case 'automation.waitForDownload':
      return await browser.waitForDownload(
        { timeoutMs: p.timeoutMs as number | undefined, fileNamePattern: p.fileNamePattern as string | undefined },
        signal
      );
    case 'automation.createCheckpoint':
      return await browser.createCheckpoint(p.name as string | undefined);
    case 'automation.rollbackCheckpoint':
      return await browser.rollbackCheckpoint(String(p.name), signal);
    case 'automation.act': {
      const actRes = await browser.act(p as any, signal);
      if (actRes.challengeDetected && p.autoChallengeIntervention !== false && taskId) {
        try {
          const req = tasks.requestHumanIntervention(taskId, {
            reason: `Tantangan Bot / CAPTCHA Terdeteksi saat Aksi`,
            message: actRes.message || 'Tantangan bot/CAPTCHA terdeteksi di layar. Silakan selesaikan CAPTCHA di browser lalu klik Lanjutkan.',
          });
          return {
            ...actRes,
            status: 'human_required',
            resumeToken: req.resumeToken,
            message: `${actRes.message} Tugas dialihkan ke intervensi manusia (human_required). Pengguna sedang menyelesaikan CAPTCHA di browser.`,
          };
        } catch {
          // ignore if task is already in intervention or completed
        }
      }
      return actRes;
    }

    case 'cookies.get':
      return await browser.getCookies({
        url: p.url as string | undefined,
        name: p.name as string | undefined,
        domain: p.domain as string | undefined,
        all: p.all as boolean | undefined,
        profileId: taskProfileId,
      });
    case 'cookies.export':
      return await browser.exportCookies({
        format: p.format as 'netscape' | 'json' | undefined,
        url: p.url as string | undefined,
        domain: p.domain as string | undefined,
        domains: p.domains as string[] | undefined,
        filePath: p.filePath as string | undefined,
        includeContent: p.includeContent as boolean | undefined,
        includeHttpOnlyPrefix: p.includeHttpOnlyPrefix as boolean | undefined,
        overwrite: p.overwrite as boolean | undefined,
        profileId: taskProfileId,
      });
    case 'cookies.set':
      return await browser.setCookie({
        url: p.url as string | undefined,
        name: String(p.name),
        value: String(p.value),
        domain: p.domain as string | undefined,
        path: p.path as string | undefined,
        secure: p.secure as boolean | undefined,
        httpOnly: p.httpOnly as boolean | undefined,
        sameSite: p.sameSite as any,
        expirationDate: p.expirationDate as number | undefined,
      });
    case 'storage.get':
      return await browser.getStorage({
        type: (p.type as 'local' | 'session') || 'local',
        key: p.key as string | undefined,
      });
    case 'storage.set':
      return await browser.setStorage({
        type: (p.type as 'local' | 'session') || 'local',
        action: (p.action as 'set' | 'remove' | 'clear') || 'set',
        key: p.key as string | undefined,
        value: p.value !== undefined ? String(p.value) : undefined,
      });
    case 'automation.dragAndDrop':
      return await browser.dragAndDrop(p as any, signal);
    case 'automation.mouseMove':
      return await browser.mouseMove(p as any, signal);
    case 'automation.drawPath':
      return await browser.drawPath(p as any, signal);
    default: throw new RpcError('UNKNOWN_METHOD', 'Metode tidak tersedia.');
  }
  return { ok: true };
}
