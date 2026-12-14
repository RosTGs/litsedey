import AppKit
import WebKit
import AVFoundation

final class StudioApp: NSObject, NSApplicationDelegate, WKNavigationDelegate, WKUIDelegate, WKDownloadDelegate {
    var window: NSWindow!
    var web: WKWebView!
    var sceneWindow: NSWindow?
    var server: Process?
    let address = URL(string: "http://127.0.0.1:18321")!
    let root = Bundle.main.bundleURL.deletingLastPathComponent()

    func applicationDidFinishLaunching(_ notification: Notification) {
        NSApp.setActivationPolicy(.regular)
        let menu = NSMenu()
        let item = NSMenuItem(); menu.addItem(item)
        let submenu = NSMenu(); item.submenu = submenu
        submenu.addItem(withTitle: "О программе Лицедей", action: #selector(about), keyEquivalent: "")
        submenu.addItem(NSMenuItem.separator())
        submenu.addItem(withTitle: "Завершить Лицедей", action: #selector(NSApplication.terminate(_:)), keyEquivalent: "q")
        let editItem = NSMenuItem(title: "Правка", action: nil, keyEquivalent: ""); menu.addItem(editItem)
        let editMenu = NSMenu(title: "Правка"); editItem.submenu = editMenu
        editMenu.addItem(withTitle: "Копировать", action: #selector(NSText.copy(_:)), keyEquivalent: "c")
        editMenu.addItem(withTitle: "Вставить", action: #selector(NSText.paste(_:)), keyEquivalent: "v")
        editMenu.addItem(withTitle: "Вырезать", action: #selector(NSText.cut(_:)), keyEquivalent: "x")
        editMenu.addItem(withTitle: "Выделить всё", action: #selector(NSText.selectAll(_:)), keyEquivalent: "a")
        NSApp.mainMenu = menu
        let viewItem = NSMenuItem(title: "Вид", action: nil, keyEquivalent: ""); menu.addItem(viewItem)
        let viewMenu = NSMenu(title: "Вид"); viewItem.submenu = viewMenu
        viewMenu.addItem(withTitle: "Обновить окно", action: #selector(reload), keyEquivalent: "r")
        let config = WKWebViewConfiguration()
        config.mediaTypesRequiringUserActionForPlayback = []
        web = WKWebView(frame: .zero, configuration: config)
        web.navigationDelegate = self; web.uiDelegate = self
        window = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 1440, height: 940), styleMask: [.titled,.closable,.miniaturizable,.resizable], backing: .buffered, defer: false)
        window.title = "Лицедей · Мастерская персонажей"
        window.minSize = NSSize(width: 760, height: 680)
        window.contentView = web; window.center(); window.makeKeyAndOrderFront(nil)
        NSApp.activate(ignoringOtherApps: true)
        connect(attempt: 0)
    }

    func connect(attempt: Int) {
        var request = URLRequest(url: address.appendingPathComponent("api/bootstrap")); request.timeoutInterval = 12
        URLSession.shared.dataTask(with: request) { data, response, error in
            DispatchQueue.main.async {
                if let data = data, let value = try? JSONSerialization.jsonObject(with: data) as? [String:Any], value["app"] as? String == "kadr-ai-studio" {
                    let page = self.requestedProject.flatMap { URL(string: self.address.absoluteString + "/?editor=1#project=" + $0) } ?? self.address
                    self.web.load(URLRequest(url: page)); return
                }
                if attempt == 0 { self.startServer() }
                if attempt < 30 {
                    DispatchQueue.main.asyncAfter(deadline: .now() + 0.5) { self.connect(attempt: attempt + 1) }
                } else {
                    let alert = NSAlert(); alert.messageText = "Не удалось запустить редактор"
                    alert.informativeText = "Проверьте зависимости Python и журнал data/server.log. Папка Лицедей.app должна находиться рядом с server.py."
                    alert.runModal()
                }
            }
        }.resume()
    }

    // open -n Лицедей.app --args --project-id <existing project ID> [--study-snapshot]
    private var requestedProject: String? {
        let args = CommandLine.arguments
        guard let i = args.firstIndex(of: "--project-id"), i+1 < args.count,
              args[i+1].range(of: "^[0-9a-f]{32}$", options: .regularExpression) != nil else { return nil }
        return args[i+1]
    }
    private var capturedProject = false
    private func captureProject(_ id: String) {
        guard !capturedProject, CommandLine.arguments.contains("--study-snapshot") else { return }
        capturedProject = true
        Task { @MainActor in
            let folder = root.appendingPathComponent("data/snapshots/").appendingPathComponent(id)
            do {
                try FileManager.default.createDirectory(at: folder, withIntermediateDirectories: true)
                let ready = """
                const deadline=Date.now()+120000;
                while(typeof S==='undefined'||!S.editorReady){
                  if(Date.now()>deadline)throw Error('Project not ready');
                  await new Promise(r=>setTimeout(r,150));
                }
                if(S.project.id!==pid||S.dirty||!renderer)throw Error('Unexpected editor state');
                const p=S.project;
                if(!p.layers.every(l=>S.images.has(l.asset)))throw Error('Missing layer image');
                return JSON.stringify({id:p.id,name:p.name,layers:p.layers.length,images:S.images.size,
                    clips:Object.keys(p.clips||{}),renderer:renderer.mesh.constructor.name});
                """
                guard let info = try await web.callAsyncJavaScript(ready, arguments:["pid":id], in:nil, contentWorld:.page) as? String else { throw CocoaError(.coderInvalidValue) }
                try info.write(to:folder.appendingPathComponent("window.json"),atomically:true,encoding:.utf8)
                let shot = try await web.takeSnapshot(configuration:nil)
                guard let data = shot.tiffRepresentation, let png = NSBitmapImageRep(data:data)?.representation(using:.png,properties:[:]) else { throw CocoaError(.coderInvalidValue) }
                try png.write(to:folder.appendingPathComponent("editor.png"),options:.atomic)
                // Render detached poses. No slider, selection, history, file or camera changes.
                let pose = """
                if(S.project.id!==pid||S.dirty)throw Error('Project changed');
                const p={...S.project,parameters:S.project.parameters.map(q=>({...q,value:
                  axes[q.id]===1?q.max:axes[q.id]===-1?q.min:q.default}))};
                const c=renderer.render(p,S.images,Rig.evaluator(p));
                return c.toDataURL('image/png').split(',')[1];
                """
                let tests: [(String,[String:Int])] = [
                  ("rest",[:]),("left",["ParamAngleX":-1]),("right",["ParamAngleX":1]),
                  ("up",["ParamAngleY":1]),("down",["ParamAngleY":-1]),("tilt",["ParamAngleZ":1]),
                  ("body",["ParamBodyAngleX":1]),("diagonal",["ParamAngleX":1,"ParamAngleY":-1]),
                  ("mix",["ParamAngleX":-1,"ParamAngleY":1,"ParamAngleZ":1,"ParamEyeLOpen":-1,"ParamEyeBallX":1,"ParamMouthOpenY":1])
                ]
                for (name,axes) in tests {
                    guard let encoded = try await web.callAsyncJavaScript(pose, arguments:["pid":id,"axes":axes],in:nil,contentWorld:.page) as? String, let data=Data(base64Encoded:encoded) else { throw CocoaError(.coderInvalidValue) }
                    try data.write(to:folder.appendingPathComponent(name+".png"),options:.atomic)
                }
                // Optional, explicit preview in the newly opened study window.
                // --study-snapshot --physics-snapshot <output id> <time, seconds>
                let args = CommandLine.arguments
                // Preview an editable binding in a fresh study window, with no writes to the model.
                if let i = args.firstIndex(of:"--bone-snapshot"), i+2 < args.count,
                   let t = Double(args[i+2]), t.isFinite {
                    let preview = """
                    if (S.project.id!==pid||S.dirty||S.playing||Capture.active||document.querySelector('dialog[open]'))
                      throw Error('Editor unavailable');
                    const p=S.project, entry=Flex.collect(p).find(({d})=>d.id===rig);
                    if(!entry||time<0||time>p.duration)throw Error('Unknown binding or time');
                    document.querySelector('[data-tab="animation"]').click();
                    const by=id=>document.getElementById('bone-'+id);
                    by('settings').click();
                    const select=by('rig'),seek=by('seek'),enabled=by('sim'),cv=by('view');
                    select.value=rig;select.dispatchEvent(new Event('change'));
                    seek.value=String(time);seek.dispatchEvent(new Event('input'));
                    const joints=[...document.querySelectorAll('[data-joint]')];
                    if(joints.length!==Armature.count(entry.d))throw Error('Missing joints');
                    joints.at(-1).click();
                    const snapshot=()=>cv.toDataURL('image/png'),caption=()=>by('caption').textContent;
                    const a=snapshot(),on=caption();
                    enabled.click();const b=snapshot(),off=caption();enabled.click();
                    if(a===b||!enabled.checked||caption()!==on||S.dirty||Capture.active)
                      throw Error('Bone preview mismatch');
                    await new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve(true))));
                    return JSON.stringify({id:pid,time,rig,on,off,changed:a!==b,enabled:enabled.checked,
                      mode:entry.d.mode,count:joints.length,active:p.active_clip,bindings:select.options.length,
                      groups:p.physics.length,camera:Capture.active,dirty:S.dirty,revision:p._revision});
                    """
                    let inputs: [String:Any] = ["pid":id,"time":t,"rig":args[i+1]]
                    guard let info = try await web.callAsyncJavaScript(preview,arguments:inputs,in:nil,contentWorld:.page) as? String else { throw CocoaError(.coderInvalidValue) }
                    let screen = try await web.takeSnapshot(configuration:nil)
                    guard let bytes = screen.tiffRepresentation, let png = NSBitmapImageRep(data:bytes)?.representation(using:.png,properties:[:]) else { throw CocoaError(.coderInvalidValue) }
                    try png.write(to:folder.appendingPathComponent("bones.png"),options:.atomic)
                    try info.write(to:folder.appendingPathComponent("bones.json"),atomically:true,encoding:.utf8)
                    return
                }
                if let i = args.firstIndex(of:"--physics-snapshot"), i+2 < args.count,
                   let t = Double(args[i+2]), t.isFinite {
                    let preview = """
                    if(S.project.id!==pid||S.dirty||S.playing||Capture.active||document.querySelector('dialog[open]'))
                      throw Error('Editor unavailable');
                    const p=S.project, i=p.physics.findIndex(g=>g.output===output);
                    if(i<0||time<0||time>p.duration)throw Error('Unknown group or time');
                    document.querySelector('[data-tab="animation"]').click();
                    document.getElementById('physics-settings').click();
                    const group=document.getElementById('sim-group'),seek=document.getElementById('sim-seek');
                    group.value=String(i);group.dispatchEvent(new Event('change'));
                    seek.value=String(time);seek.dispatchEvent(new Event('input'));
                    const enabled=document.getElementById('sim-on');
                    const read=()=>Number(document.getElementById('sim-value').textContent);
                    const on=read();
                    enabled.click();const off=read();enabled.click();
                    const ref=LivePreview.animatedValues(p,time,true)[output];
                    const raw=LivePreview.animatedValues(p,time,false)[output];
                    if(Math.abs(ref-on)>.00051||Math.abs(raw-off)>.00051||S.dirty||Capture.active)
                      throw Error('Physics preview mismatch');
                    const canvas=document.getElementById('live-canvas'),ctx=canvas.getContext('2d');
                    if(!ctx.getImageData(0,0,canvas.width,canvas.height).data.some((v,i)=>i%4===3&&v>32))
                      throw Error('Live canvas is empty');
                    return JSON.stringify({id:pid,time,output,ref,raw,on,off,active:p.active_clip,
                      groups:p.physics.length,bones:document.querySelectorAll('[data-bone]').length,
                      camera:Capture.active,dirty:S.dirty,revision:p._revision});
                    """
                    let inputs: [String:Any] = ["pid":id,"time":t,"output":args[i+1]]
                    guard let info = try await web.callAsyncJavaScript(preview,arguments:inputs,in:nil,contentWorld:.page) as? String else { throw CocoaError(.coderInvalidValue) }
                    let screen = try await web.takeSnapshot(configuration:nil)
                    guard let bytes = screen.tiffRepresentation, let png = NSBitmapImageRep(data:bytes)?.representation(using:.png,properties:[:]) else { throw CocoaError(.coderInvalidValue) }
                    try png.write(to:folder.appendingPathComponent("physics.png"),options:.atomic)
                    try info.write(to:folder.appendingPathComponent("physics.json"),atomically:true,encoding:.utf8)
                }
            } catch {
                try? String(describing:(error as NSError).userInfo).write(to:folder.appendingPathComponent("error.txt"),atomically:true,encoding:.utf8)
            }
        }
    }

    func webView(_ webView: WKWebView, didFinish navigation: WKNavigation!) {
        if webView === web, let id = requestedProject {
            captureProject(id)
            return
        }
    }

    func startServer() {
        let candidates = [root.appendingPathComponent(".venv/bin/python")]
        guard let python = candidates.first(where: { FileManager.default.isExecutableFile(atPath: $0.path) }) else { return }
        let process = Process(); process.executableURL = python
        process.arguments = [root.appendingPathComponent("server.py").path]
        process.currentDirectoryURL = root
        let data = root.appendingPathComponent("data")
        try? FileManager.default.createDirectory(at: data, withIntermediateDirectories: true)
        let log = data.appendingPathComponent("server.log")
        if !FileManager.default.fileExists(atPath: log.path) { FileManager.default.createFile(atPath: log.path, contents: nil) }
        if let handle = try? FileHandle(forWritingTo: log) { handle.seekToEndOfFile(); process.standardOutput = handle; process.standardError = handle }
        do { try process.run(); server = process } catch { NSLog("Лицедей server launch failed: %@",error.localizedDescription) }
    }

    @objc func about() {
        let alert = NSAlert(); alert.messageText = "Лицедей · Мастерская персонажей 0.8.0"
        alert.informativeText = "Собственный редактор 2D-сеток, ключевых форм и анимаций. AI: fal и ComfyUI. Экспорт: PSD, PNG, motion3.json, exp3.json. Внешняя сборка из PSD доступна с PSD2Live. Локальный сервис продолжает генерацию после закрытия окна."
        alert.runModal()
    }
    @available(macOS 12.0, *)
    func webView(_ webView: WKWebView, requestMediaCapturePermissionFor origin: WKSecurityOrigin, initiatedByFrame frame: WKFrameInfo, type: WKMediaCaptureType, decisionHandler: @escaping (WKPermissionDecision) -> Void) {
        guard origin.host == "127.0.0.1", origin.port == 18321, frame.isMainFrame, (type == .camera || type == .microphone) else { decisionHandler(.deny); return }
        NSApp.activate(ignoringOtherApps: true)
        AVCaptureDevice.requestAccess(for: type == .microphone ? .audio : .video) { allowed in
            DispatchQueue.main.async { decisionHandler(allowed ? .grant : .deny) }
        }
    }
    @objc func reload() { web.reload() }
    func applicationShouldTerminateAfterLastWindowClosed(_ sender: NSApplication) -> Bool { true }
    func webView(_ webView: WKWebView, runOpenPanelWith parameters: WKOpenPanelParameters, initiatedByFrame frame: WKFrameInfo, completionHandler: @escaping ([URL]?) -> Void) {
        let panel = NSOpenPanel(); panel.allowsMultipleSelection = parameters.allowsMultipleSelection; panel.canChooseDirectories = false
        panel.beginSheetModal(for: window) { response in completionHandler(response == .OK ? panel.urls : nil) }
    }
    func webView(_ webView: WKWebView, createWebViewWith configuration: WKWebViewConfiguration,
                 for navigationAction: WKNavigationAction, windowFeatures: WKWindowFeatures) -> WKWebView? {
        let origin = navigationAction.sourceFrame.securityOrigin
        guard webView === web, origin.host == "127.0.0.1", origin.port == 18321,
              navigationAction.targetFrame == nil,
              navigationAction.request.url?.absoluteString == "about:blank" || navigationAction.request.url == nil else { return nil }
        let scene = WKWebView(frame: .zero, configuration: configuration)
        scene.navigationDelegate = self
        scene.uiDelegate = self
        let output = NSWindow(contentRect: NSRect(x: 0, y: 0, width: 720, height: 780),
                              styleMask: [.titled, .closable, .resizable, .miniaturizable], backing: .buffered, defer: false)
        output.title = "Лицедей · Сцена"
        output.isReleasedWhenClosed = false
        output.contentView = scene
        sceneWindow?.close()
        sceneWindow = output
        output.center()
        output.makeKeyAndOrderFront(nil)
        return scene
    }

    func webViewDidClose(_ webView: WKWebView) {
        if webView === sceneWindow?.contentView { sceneWindow?.close() }
    }
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction, decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if navigationAction.shouldPerformDownload { decisionHandler(.download); return }
        guard let url = navigationAction.request.url else { decisionHandler(.cancel); return }
        if webView === sceneWindow?.contentView {
            decisionHandler(url.absoluteString == "about:blank" ? .allow : .cancel)
        } else if url.host == "127.0.0.1" && url.port == 18321 { decisionHandler(.allow) }
        else { decisionHandler(.cancel) }
    }
    func webView(_ webView: WKWebView, navigationAction: WKNavigationAction, didBecome download: WKDownload) { download.delegate = self }
    func download(_ download: WKDownload, decideDestinationUsing response: URLResponse, suggestedFilename: String, completionHandler: @escaping (URL?) -> Void) {
        let folder = FileManager.default.urls(for: .downloadsDirectory, in: .userDomainMask).first!
        let file = folder.appendingPathComponent("Лицедей-" + UUID().uuidString.prefix(6) + "-" + suggestedFilename)
        completionHandler(file)
    }
    func downloadDidFinish(_ download: WKDownload) { }
}
let app = NSApplication.shared
let delegate = StudioApp()
app.delegate = delegate
app.run()
