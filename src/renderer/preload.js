'use strict';

const { contextBridge, ipcRenderer, webUtils } = require('electron');

const ALLOWED_INVOKE = new Set([
  'app:getState', 'app:openDataDir', 'app:openExternal',
  'settings:update', 'settings:test', 'models:list', 'providers:list', 'vault:deleteSecret',
  'agents:create', 'agents:update', 'agents:delete',
  'groups:create', 'groups:update', 'groups:delete',
  'conversation:create', 'conversation:get', 'conversation:rename', 'conversation:delete',
  'chat:send', 'chat:stop', 'chat:regenerate', 'chat:edit', 'chat:setModel', 'conversation:setCompare', 'conversation:export', 'app:revealPath', 'app:backup',
  'kb:list', 'kb:docs', 'kb:create', 'kb:update', 'kb:delete', 'kb:addDoc', 'kb:addFile', 'kb:deleteDoc', 'kb:search',
  'snippet:list', 'snippet:create', 'snippet:update', 'snippet:delete',
  'translate:run', 'translate:languages',
  'webdav:get', 'webdav:save', 'webdav:test', 'webdav:upload', 'webdav:list', 'webdav:restore', 'app:relaunch',
  'quick:hide', 'quick:show', 'quick:init', 'quick:send', 'quick:new', 'quick:useConversation', 'quick:attach', 'quick:pick', 'quick:maximize', 'quick:minimize', 'quick:status',
  'quickbubble:status',
  'pet:state', 'pet:dragStart', 'pet:dragMove', 'pet:dragEnd', 'pet:toggle', 'pet:open', 'pet:drop', 'pet:hide', 'pet:menu', 'pet:close', 'pet:status', 'pet:preview',
  'mcp:catalog', 'mcp:catalog:add', 'mcp:catalog:stats',
  'mcp:connectors', 'mcp:connectors:stats', 'mcp:connectors:connect', 'mcp:login', 'mcp:cancelLogin', 'mcp:logout',
  'account:status', 'account:signUp', 'account:signIn', 'account:resetPassword', 'account:google', 'account:cancelGoogle', 'account:refresh', 'account:signOut', 'account:check',
  'search:conversations',
  'fk:list', 'fk:search', 'fk:read', 'fk:save', 'fk:create', 'fk:import', 'fk:importBuffer', 'fk:delete', 'fk:open', 'fk:reveal',
  'editor:list', 'editor:get', 'editor:create', 'editor:open', 'editor:input', 'editor:undo', 'editor:redo', 'editor:save', 'editor:saveAs', 'editor:reload', 'editor:close', 'editor:reveal', 'editor:pickSave', 'editor:pickOpen',
  // 0.3.4: fájlmegnyitó (kép, PDF, dokumentum, táblázat, prezentáció, hang/videó, archívum)
  'opener:list', 'opener:openPath', 'opener:pickOpen', 'opener:get', 'opener:save', 'opener:saveAs', 'opener:pickSave',
  'opener:setText', 'opener:setDocHtml', 'opener:setCell', 'opener:setSheetText', 'opener:updateSlideBody', 'opener:extract', 'opener:pickFolder',
  'opener:openEntry', 'opener:close', 'opener:reveal', 'opener:openExternal', 'opener:ocr',
  // 0.3.9: előnézet (helyi statikus kiszolgáló, élő előnézet, rendszer böngésző)
  'preview:file', 'preview:project', 'preview:live', 'preview:kind', 'preview:openExternal',
  // 0.3.8–0.3.9: PDF- és archívum-szerkesztő műveletek, kép átgenerálása, chatenkénti gondolkodási szint
  'opener:pdfOp', 'opener:arcOp', 'opener:pickImage', 'image:regenerate', 'chat:setReasoning',
  'channels:list', 'channels:add', 'channels:update', 'channels:delete', 'channels:toggle', 'channels:test', 'channels:simulate',
  'ocr:status', 'ocr:file', 'speech:status', 'speech:transcribe', 'speech:set-key', 'speech:clear-key', 'stats:get',
  'update:status', 'update:check', 'update:download', 'update:install',
  'place:state', 'place:setEnabled', 'place:setMode', 'place:detect', 'place:setManual', 'place:clear',
  'notes:create', 'notes:update', 'notes:delete',
  'notes:folder:create', 'notes:folder:update', 'notes:folder:delete', 'notes:preferences',
  // 0.3.3: jegyzet-felhőszinkron a telefonnal
  'notesSync:status', 'notesSync:save', 'notesSync:now',
  // 0.3.8: chat- és beállítás-szinkron
  'chatSync:status', 'chatSync:save', 'chatSync:now', 'settingsSync:status', 'settingsSync:save', 'settingsSync:now',
  'task:create', 'task:update', 'task:delete', 'page:add', 'page:delete',
  'files:list', 'files:read', 'files:pick', 'files:importBuffer', 'files:delete', 'files:open', 'files:reveal',
  // 0.3.9: projektek a Fájlok panelen (több mappa, mappafa)
  'projects:list', 'projects:add', 'projects:addPath', 'projects:remove', 'projects:rename', 'projects:setActive', 'projects:tree',
  'dialog:saveText', 'dialog:pickFolder',
  'browser:saveState', 'browser:historyAdd',
  'rpc:reply', 'approval:respond',
  'mcp:list', 'mcp:add', 'mcp:update', 'mcp:delete', 'mcp:reconnect', 'mcp:disconnect', 'mcp:refresh',
  'schedule:list', 'schedule:add', 'schedule:update', 'schedule:delete', 'schedule:run',
  'image:generate',
  'paint:read',
  'paint:save',
  'chatfile:saveAs', 'chatfile:reveal', 'chatfile:open',
  'jobs:list', 'jobs:resume', 'jobs:cancel', 'jobs:remove',
  'macros:list', 'macros:record:start', 'macros:record:stop', 'macros:run', 'macros:update', 'macros:delete',
  'undo:list', 'undo:revert', 'undo:revertLast',
  'watchers:list', 'watchers:add', 'watchers:update', 'watchers:toggle', 'watchers:remove', 'watchers:pick-folder', 'watchers:scan',
  'background:status', 'background:set', 'background:log', 'background:runNow',
  // 0.3.1: terv mód, költségkeret, globális keresés, elágazás, PNG export, megosztás/továbbítás
  'conversation:branch', 'conversation:setPlanMode', 'plan:approve', 'plan:cancel', 'plan:revise',
  'budget:status', 'budget:check', 'search:global', 'export:savePng',
  'share:targets', 'share:send', 'share:incoming', 'share:windows', 'share:pick',
  // 0.3.2: távoli elérés (telefon) – párosítás, eszközök, átjáró, fájlok
  'remote:status', 'remote:set', 'remote:newCode', 'remote:revoke', 'remote:revokeAll', 'remote:relayCheck', 'remote:clearLog', 'remote:addOutbox', 'remote:openFolder', 'remote:removeFile',
  // 0.3.5: csoportos chat meghívókóddal
  'group:create', 'group:join', 'group:info', 'group:sync', 'group:post', 'group:removeMember', 'group:rotate', 'group:leave', 'group:visible',
  // 0.3.5: kétirányú távoli vezérlés
  'remote:ctlStart', 'remote:ctlStop', 'remote:ctlFrame', 'remote:ctlCmd', 'remote:ctlPending', 'remote:ctlRespond', 'remote:ctlStatus', 'remote:ctlWake', 'remote:ctlPickFile', 'remote:ctlSaveFile', 'remote:ctlStopIncoming'
  // 0.4.0: MCP-szerver mód, bővítmény-fogadó végpont, PDF export
  , 'mcpsrv:status', 'mcpsrv:set', 'mcpsrv:newToken', 'extsrv:status', 'extsrv:set', 'extsrv:newToken', 'export:savePdf'
  // 0.4.1: WebPages
  , 'pages:state', 'pages:create', 'pages:update', 'pages:publish', 'pages:unpublish', 'pages:delete', 'pages:preview', 'pages:openUrl', 'pages:openFolder', 'pages:reveal'
  // 0.4.1: MCP-szerver egykattintásos csatlakozás, bővítmény csomagolás és letöltés
  , 'mcpsrv:clients', 'mcpsrv:connect', 'extsrv:prepare', 'extsrv:openFolder', 'extsrv:downloadZip'
  // 0.4.2: TreeDocs és TreeSlides stúdió, AI-segédek, export, közzététel, dokumentum-szinkron
  , 'studios:state', 'studios:get', 'studios:create', 'studios:save', 'studios:rename', 'studios:duplicate', 'studios:delete',
  'studios:import', 'studios:exportNative','studios:versions','studios:restoreVersion','studios:versionDoc','studios:saveBinary','studios:exportImages','studios:convertPick', 'studios:export', 'studios:publish', 'studios:unpublish', 'studios:openUrl',
  'studios:openFolder', 'studios:reveal', 'studios:templates', 'studios:saveTemplate', 'studios:deleteTemplate', 'studios:ai',
  'docsSync:status', 'docsSync:now'
  // 0.4.3: Játékok (játékstúdió)
  , 'games:state', 'games:create', 'games:update', 'games:rebuild', 'games:aiEdit', 'games:preview', 'games:publish',
  'games:unpublish', 'games:delete', 'games:openUrl', 'games:openFolder'
  // 0.4.4
  , 'treed:state', 'treed:create', 'treed:update', 'treed:aiEdit', 'treed:rebuild', 'treed:preview', 'treed:export', 'treed:exportNative',
  'treed:publish', 'treed:unpublish', 'treed:delete', 'treed:check', 'treed:openUrl', 'treed:openFolder', 'treed:import'
  // 0.4.6: TreeApps (app-stúdió) – létrehozás, AI módosítás, fordítás, telepítés, export, közzététel
  , 'apps:state', 'apps:create', 'apps:update', 'apps:aiEdit', 'apps:build', 'apps:install', 'apps:preview',
  'apps:export', 'apps:publish', 'apps:unpublish', 'apps:delete', 'apps:openUrl', 'apps:openFolder', 'apps:openArtifact'
  // 0.4.7: „csak csináld” mód, hosszú távú memória és szinkronja, Byte-csapat feladattábla
  , 'conversation:setJustDo', 'memory:list', 'memory:add', 'memory:update', 'memory:remove', 'memorySync:status', 'memorySync:configure', 'memorySync:sync',
  'team:board', 'team:add', 'team:assign', 'team:run', 'team:runTask', 'team:remove', 'team:clearDone'
  // 0.4.8: iOS ingyenes útjai – Expo/EAS bejelentkezés, felhőbeli build követése és letöltése, xtool, Codemagic, GitHub workflow
  , 'ios:state', 'ios:expoLogin', 'ios:expoLogout', 'ios:expoToken', 'ios:codemagicConnect', 'ios:xtoolSetup',
  'apps:iosStatus', 'apps:iosDownload', 'apps:iosXtool', 'apps:iosGithub'
  // 0.4.9: beépített böngésző adattára (előzmények, jelszavak, beállítások, könyvjelzők, letöltések),
  // a böngésző-adatok szinkronja és a Quick Chat összecsukása (lebegő kör)
  , 'bdata:summary', 'bdata:history:list', 'bdata:history:add', 'bdata:history:remove', 'bdata:history:clear', 'bdata:history:export',
  'bdata:settings:set', 'bdata:bookmarks:list', 'bdata:bookmarks:add', 'bdata:bookmarks:remove',
  'bdata:passwords:list', 'bdata:passwords:add', 'bdata:passwords:update', 'bdata:passwords:remove', 'bdata:passwords:import', 'bdata:passwords:importFile', 'bdata:passwords:export',
  'bdata:downloads:list', 'bdata:downloads:remove', 'bdata:downloads:clear', 'bdata:downloads:open', 'bdata:openPath', 'bdata:pickDir',
  'browsersync:status', 'browsersync:save', 'browsersync:now',
  'moredatasync:status', 'moredatasync:save', 'moredatasync:now',
  // 0.5.1: a másik eszközről szinkronizált adatok (projektek, megnyitott fájlok, szerkesztő-dokumentumok, visszavonás-napló, statisztika)
  'moredata:foreign',
  'quick:collapse', 'quick:expand', 'quickbubble:down', 'quickbubble:up', 'quickbubble:apply',
  // 0.6.0: PDF Szerkesztő és univerzális fájlkonvertáló
  'pdf:open', 'pdf:close', 'pdf:apply', 'pdf:undo', 'pdf:redo', 'pdf:reset', 'pdf:render', 'pdf:texts', 'pdf:search', 'pdf:ocr',
  'pdf:save', 'pdf:extract', 'pdf:merge', 'pdf:split', 'pdf:pickImage', 'pdf:convert', 'pdf:info', 'pdf:bytes', 'pdf:openShared',
  // 0.6.1: szöveg átírása a helyén (szóhelyek) és kötegelt PDF-feldolgozás
  'pdf:textItems', 'pdf:batch', 'pdf:batchPick',
  // 0.6.1: PDF fájlszinkron
  'pdfsync:status', 'pdfsync:now', 'pdfsync:list', 'pdfsync:add', 'pdfsync:remove',
  // 0.6.1: helyesírás/elválasztás és a megosztott dokumentum-szobák (közös szerkesztés, megjegyzések)
  'spell:check', 'spell:suggest', 'spell:hyphenate', 'spell:addWord', 'spell:info',
  'slideremote:start','slideremote:sync','slideremote:poll','slideremote:stop','slideremote:info','collab:list', 'collab:create', 'collab:join', 'collab:push', 'collab:pull', 'collab:local', 'collab:leave',
  'collab:comments:list', 'collab:comments:add', 'collab:comments:delete', 'collab:presence:set', 'collab:presence:list',
  'file:convert', 'file:convertTargets', 'file:convertPick',
  // 0.7.0: TreeAI Live – a hívás naplója a chatben (info-üzenet)
  'live:log'
]);

const ALLOWED_EVENTS = new Set([
  'chat:started', 'chat:delta', 'chat:round-end', 'chat:end',
  'message:added', 'message:updated', 'conversations:changed', 'conversation:reload',
  'agents:changed', 'groups:changed', 'notes:changed', 'collab:changed', 'files:changed',
  'chatsync:status', 'settingssync:status',
  'settings:changed', 'mcp:changed', 'schedule:changed', 'schedule:run', 'panel:open', 'shell:output', 'group:delegate', 'browser:changed', 'kb:changed',
  'rpc:request', 'approval:request', 'approval:resolved', 'webview:new-window', 'quick:open',
  'quick:attachments', 'quick:reset', 'chatfile:open', 'settings:open', 'account:changed', 'channels:changed', 'pet:changed',
  'update:status', 'ocr:progress', 'kb:ocrProgress', 'fk:changed', 'editor:changed', 'activity:thumb', 'place:changed', 'pet:anim', 'cage:phase',
  'jobs:changed', 'macros:changed', 'watchers:changed', 'undo:changed', 'background:changed', 'background:log', 'background:done',
  // 0.3.1
  'notification:open', 'share:incoming', 'budget:changed', 'chat:planning', 'basket:changed',
  // 0.3.2
  'remote:changed',
  // 0.3.3
  'notes:sync',
  // 0.3.4
  'opener:changed', 'opener:open',
  // 0.3.5
  'group:changed', 'remote:ctl', 'remote:ctl-request',
  // 0.3.6
  'mcp:auth-url',
  // 0.3.9
  'projects:changed'
  // 0.4.0
  , 'mcpsrv:changed', 'ext:changed', 'ext:received'
  // 0.4.1
  , 'pages:changed'
  // 0.4.2
  , 'studios:changed', 'docs:sync'
  // 0.4.3
  , 'games:changed'
  // 0.4.4
  , 'treed:changed'
  // 0.4.5: a gondolkodás (reasoning) élő közvetítése – eddig hiányzott az engedélyezett események közül,
  // ezért a főfolyamat által küldött chat:reasoning események nem értek el a felületre.
  , 'chat:reasoning'
  // 0.4.6
  , 'apps:changed'
  // 0.4.7: hosszú távú memória (változás, szinkron-állapot) és a Byte-csapat feladattáblája
  , 'memory:changed', 'memorysync:status', 'team:changed', 'team:run'
  // 0.4.8: iOS állapot változott (Expo bejelentkezés, token, Codemagic)
  , 'ios:changed'
  // 0.4.9: böngésző-adatok változása és szinkron-állapot
  , 'bdata:changed', 'browsersync:status', 'moredatasync:status', 'moredata:changed', 'quickbubble:state'
  // 0.6.0
  , 'pdf:changed'
  // 0.6.1: kötegelt PDF-feldolgozás kész
  , 'pdf:batchDone'
  // 0.6.1: PDF fájlszinkron állapota / változása
  , 'pdfsync:status', 'pdfsync:changed'
]);

contextBridge.exposeInMainWorld('treeai', {
  invoke(channel, payload) {
    if (!ALLOWED_INVOKE.has(channel)) return Promise.reject(new Error(`Nem engedélyezett művelet: ${channel}`));
    return ipcRenderer.invoke(channel, payload);
  },
  on(channel, callback) {
    if (!ALLOWED_EVENTS.has(channel)) return () => {};
    const listener = (_event, data) => { try { callback(data); } catch (err) { console.error(err); } };
    ipcRenderer.on(channel, listener);
    return () => ipcRenderer.removeListener(channel, listener);
  },
  // Fájl útvonala egy drag & drop-tal kapott File objektumból (Electron 32+ óta így érhető el).
  getPathForFile(file) {
    try { return webUtils && webUtils.getPathForFile ? webUtils.getPathForFile(file) : (file && file.path) || ''; }
    catch (_) { return ''; }
  }
});
