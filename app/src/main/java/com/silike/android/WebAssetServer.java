package com.silike.android;

import android.content.Context;
import android.content.res.AssetManager;

import java.io.IOException;
import java.io.InputStream;
import java.net.InetAddress;
import java.net.ServerSocket;
import java.util.HashMap;
import java.util.Locale;
import java.util.Map;

import fi.iki.elonen.NanoHTTPD;

/**
 * 把 assets/web/ 映射成一个本地 HTTP 服务。
 * 关键点：为所有响应加上 COOP/COEP 头，让 WebView 获得 crossOriginIsolated，
 * 这样 silike 的 SharedArrayBuffer / WASM 多线程才能工作。
 */
public class WebAssetServer extends NanoHTTPD {

    private static final String ASSET_ROOT = "web";
    private final AssetManager assets;
    private final java.io.File filesDir;
    private final Map<String, String> extraHeaders = new HashMap<>();

    /** 记录每个扩展名对应的 MIME，WASM 必须是 application/wasm 才能 compileStreaming。 */
    private static String mime(String path) {
        String p = path.toLowerCase(Locale.ROOT);
        if (p.endsWith(".html")) return "text/html; charset=utf-8";
        if (p.endsWith(".js") || p.endsWith(".mjs")) return "text/javascript; charset=utf-8";
        if (p.endsWith(".css")) return "text/css; charset=utf-8";
        if (p.endsWith(".json") || p.endsWith(".webmanifest")) return "application/json; charset=utf-8";
        if (p.endsWith(".wasm")) return "application/wasm";
        if (p.endsWith(".png")) return "image/png";
        if (p.endsWith(".jpg") || p.endsWith(".jpeg")) return "image/jpeg";
        if (p.endsWith(".svg")) return "image/svg+xml";
        if (p.endsWith(".gz")) return "application/gzip";
        if (p.endsWith(".ipa")) return "application/octet-stream";
        return "application/octet-stream";
    }

    public WebAssetServer(Context context, int port) throws IOException {
        super(InetAddress.getByName("127.0.0.1"), port);
        this.assets = context.getAssets();
        this.filesDir = context.getFilesDir();
        // crossOriginIsolated 的三个关键头
        extraHeaders.put("Cross-Origin-Opener-Policy", "same-origin");
        extraHeaders.put("Cross-Origin-Embedder-Policy", "require-corp");
        extraHeaders.put("Cross-Origin-Resource-Policy", "same-origin");
        extraHeaders.put("Cache-Control", "no-cache");
        extraHeaders.put("Access-Control-Allow-Origin", "*");
    }

    /** 找一个可用端口，避免和别的 App 冲突。 */
    public static int findFreePort() {
        try (ServerSocket s = new ServerSocket(0, 1, InetAddress.getByName("127.0.0.1"))) {
            return s.getLocalPort();
        } catch (IOException e) {
            return 18080;
        }
    }

    @Override
    public Response serve(IHTTPSession session) {
        String uri = session.getUri();
        if (uri == null || uri.isEmpty() || "/".equals(uri)) uri = "/index.html";
        // 去掉查询串和前导斜杠
        int q = uri.indexOf('?');
        if (q >= 0) uri = uri.substring(0, q);
        String rel = uri.startsWith("/") ? uri.substring(1) : uri;

        // 目录穿越防护
        if (rel.contains("..") || rel.startsWith("/")) {
            return plain("Forbidden", Response.Status.FORBIDDEN);
        }

        // 自定义壁纸：从应用私有目录读
        if ("custom_wallpaper".equals(rel)) {
            java.io.File f = new java.io.File(filesDir, "custom_wallpaper.img");
            if (f.exists()) {
                try {
                    Response r = newChunkedResponse(Response.Status.OK, "image/*", new java.io.FileInputStream(f));
                    for (Map.Entry<String, String> e : extraHeaders.entrySet()) r.addHeader(e.getKey(), e.getValue());
                    return r;
                } catch (IOException ignored) {}
            }
            return plain("No wallpaper", Response.Status.NOT_FOUND);
        }

        String assetPath = ASSET_ROOT + "/" + rel;
        try {
            InputStream in = assets.open(assetPath);
            Response r = newChunkedResponse(Response.Status.OK, mime(rel), in);
            for (Map.Entry<String, String> e : extraHeaders.entrySet()) {
                r.addHeader(e.getKey(), e.getValue());
            }
            return r;
        } catch (IOException e) {
            // 镜像分片等大文件从外部存储读取（不打包进 APK）
            String externalRel = rel.startsWith("root-image/") ? rel : null;
            if (externalRel != null) {
                return serveExternal(externalRel);
            }
            return plain("Not found: " + assetPath, Response.Status.NOT_FOUND);
        }
    }

    /**
     * 156MB 的镜像分片不进 APK。这里约定：用户把 root-image/ 整个目录放到
     * /sdcard/Download/DSH-Go/silike/root-image/ ，本服务直接从那里读。
     * 这样 APK 只有几 MB，镜像按需准备。
     */
    private Response serveExternal(String rel) {
        String base = "/sdcard/Download/DSH-Go/silike/";
        java.io.File f = new java.io.File(base + rel);
        if (!f.exists() || !f.isFile()) {
            return plain("Image part not found. Put it in " + base + rel, Response.Status.NOT_FOUND);
        }
        try {
            Response r = newChunkedResponse(Response.Status.OK, mime(rel), new java.io.FileInputStream(f));
            for (Map.Entry<String, String> e : extraHeaders.entrySet()) {
                r.addHeader(e.getKey(), e.getValue());
            }
            return r;
        } catch (IOException e) {
            return plain("Cannot open image part", Response.Status.INTERNAL_ERROR);
        }
    }

    private Response plain(String text, Response.Status status) {
        Response r = newFixedLengthResponse(status, "text/plain; charset=utf-8", text);
        for (Map.Entry<String, String> e : extraHeaders.entrySet()) {
            r.addHeader(e.getKey(), e.getValue());
        }
        return r;
    }
}
