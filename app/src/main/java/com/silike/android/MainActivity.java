package com.silike.android;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.webkit.ConsoleMessage;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebSettings;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;

public class MainActivity extends Activity implements DesktopBridge.ActivityBridge {

    private WebView web;
    private WebAssetServer server;
    private DesktopBridge bridge;
    private static final int REQ_WALLPAPER = 1001;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);

        web = new WebView(this);
        setContentView(web);

        // 1) 启动本地 HTTP 服务，提供 COOP/COEP 跨源隔离环境
        int port = WebAssetServer.findFreePort();
        try {
            server = new WebAssetServer(this, port);
            server.start();
        } catch (Exception e) {
            Toast.makeText(this, "本地服务启动失败: " + e.getMessage(), Toast.LENGTH_LONG).show();
            finish();
            return;
        }

        // 2) 配置 WebView：允许文件访问、调试、WASM 多线程所需设置
        WebSettings s = web.getSettings();
        s.setJavaScriptEnabled(true);
        s.setAllowFileAccess(true);
        s.setAllowContentAccess(true);
        s.setDomStorageEnabled(true);
        s.setDatabaseEnabled(true);
        s.setMediaPlaybackRequiresUserGesture(false);
        s.setUseWideViewPort(true);
        s.setLoadWithOverviewMode(true);
        s.setCacheMode(WebSettings.LOAD_NO_CACHE);
        // 允许通过 file:// 选择壁纸后回读
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            s.setAllowFileAccessFromFileURLs(true);
        }
        // 桌面版 UA，silike 检测 Chrome
        s.setUserAgentString("Mozilla/5.0 (Linux; Android 14; SilikeAndroid) "
                + "AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36");

        // 3) 注入 JS Bridge
        bridge = new DesktopBridge(this);
        bridge.setListener(this);
        web.addJavascriptInterface(bridge, "SilikeDesktop");

        // 4) WebViewClient：拦截 IPA 文件选择等
        web.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView v, WebResourceRequest req) {
                Uri u = req.getUrl();
                String scheme = u.getScheme();
                if (scheme != null && (scheme.equals("content") || scheme.equals("file"))) {
                    // IPA 选择走系统的 ACTION_OPEN_DOCUMENT 由 input[type=file] 自己处理，这里不拦
                    return false;
                }
                return false;
            }
        });

        web.setWebChromeClient(new WebChromeClient() {
            @Override
            public boolean onConsoleMessage(ConsoleMessage cm) {
                android.util.Log.d("silike-web", cm.message() + " @ " + cm.lineNumber());
                return true;
            }

            // input[type=file] 的回调：silike 用 <input id="ipa" type="file"> 选 IPA
            @Override
            public boolean onShowFileChooser(WebView v, final android.webkit.ValueCallback<Uri[]> cb,
                                             WebChromeClient.FileChooserParams params) {
                Intent intent = params.createIntent();
                intent.setType("*/*");
                try {
                    startActivityForResult(intent, REQ_WALLPAPER);
                    pickerCallback = cb;
                    return true;
                } catch (Exception e) {
                    if (cb != null) cb.onReceiveValue(null);
                    return false;
                }
            }
        });

        // 4) 加载本地服务。首次进入注入桌面自定义脚本
        String url = "http://127.0.0.1:" + port + "/index.html";
        web.loadUrl(url);
    }

    private android.webkit.ValueCallback<Uri[]> pickerCallback = null;

    @Override
    protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == REQ_WALLPAPER) {
            if (pickerCallback != null) {
                android.webkit.ValueCallback<Uri[]> cb = pickerCallback;
                pickerCallback = null;
                if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                    cb.onReceiveValue(new Uri[]{data.getData()});
                } else {
                    cb.onReceiveValue(null);
                }
            }
        } else if (requestCode == REQ_WALLPAPER + 1) {
            // 自定义壁纸：复制到应用私有目录，记下 URL 并通知网页
            if (resultCode == RESULT_OK && data != null && data.getData() != null) {
                try {
                    File dest = new File(getFilesDir(), "custom_wallpaper.img");
                    InputStream in = getContentResolver().openInputStream(data.getData());
                    FileOutputStream out = new FileOutputStream(dest);
                    byte[] buf = new byte[8192]; int n;
                    while ((in != null) && (n = in.read(buf)) > 0) out.write(buf, 0, n);
                    if (in != null) in.close();
                    out.close();
                    // 通过本地 HTTP 服务暴露这张壁纸：放到 cache 目录并记 URL
                    String url = "http://127.0.0.1:" + (server != null ? server.getListeningPort() : 0)
                            + "/custom_wallpaper";
                    DesktopPrefs p = new DesktopPrefs(this);
                    p.put(DesktopPrefs.KEY_WALLPAPER, "custom");
                    p.put("custom_wallpaper_url", url);
                    onChanged();
                    Toast.makeText(this, "壁纸已设置", Toast.LENGTH_SHORT).show();
                } catch (Exception e) {
                    Toast.makeText(this, "壁纸设置失败: " + e.getMessage(), Toast.LENGTH_SHORT).show();
                }
            }
        }
    }

    /** DesktopBridge.ActivityBridge：选择自定义壁纸文件。 */
    @Override
    public void requestWallpaperFile() {
        runOnUiThread(() -> {
            Intent i = new Intent(Intent.ACTION_GET_CONTENT);
            i.setType("image/*");
            try {
                startActivityForResult(i, REQ_WALLPAPER + 1);
            } catch (Exception ignored) {}
        });
    }

    /** 桌面设置变化后，通知网页重新应用。 */
    @Override
    public void onChanged() {
        web.evaluateJavascript("if(window.SilikeDesktop_onSettingsChanged){"
                + "window.SilikeDesktop_onSettingsChanged()}", null);
    }

    @Override
    public void onBackPressed() {
        // 让网页自己处理返回：先退出全屏 App，再退出桌面
        web.evaluateJavascript("(function(){"
                + "if(window.silikeLeaveApp){window.silikeLeaveApp();return true;}"
                + "return false;})()", value -> {
            if (!"true".equals(value)) {
                runOnUiThread(() -> {
                    if (web.canGoBack()) web.goBack();
                    else MainActivity.super.onBackPressed();
                });
            }
        });
    }

    @Override
    protected void onDestroy() {
        if (server != null) server.stop();
        if (web != null) web.destroy();
        super.onDestroy();
    }
}
