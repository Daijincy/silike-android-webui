package com.silike.android;

import android.content.Context;
import android.webkit.JavascriptInterface;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/**
 * JS Bridge：网页里的“桌面自定义”面板通过 window.SilikeDesktop 调用这里。
 * 所有方法都运行在 WebView 的后台线程，UI 变更用 evaluateJavascript 回传。
 */
public class DesktopBridge {
    private final Context context;
    private final DesktopPrefs prefs;
    private OnDesktopChangeListener listener;

    public interface OnDesktopChangeListener {
        void onChanged();
    }

    public DesktopBridge(Context context) {
        this.context = context.getApplicationContext();
        this.prefs = new DesktopPrefs(this.context);
    }

    public void setListener(OnDesktopChangeListener l) { this.listener = l; }
    private void notifyChanged() { if (listener != null) listener.onChanged(); }

    /** JS 读取当前全部桌面设置。 */
    @JavascriptInterface
    public String getSettings() {
        return prefs.snapshot().toString();
    }

    @JavascriptInterface
    public String getWallpaper() { return prefs.get(DesktopPrefs.KEY_WALLPAPER, "ocean"); }

    @JavascriptInterface
    public void setWallpaper(String name) {
        prefs.put(DesktopPrefs.KEY_WALLPAPER, name == null ? "ocean" : name);
        notifyChanged();
    }

    @JavascriptInterface
    public int getDensity() { return prefs.getInt(DesktopPrefs.KEY_DENSITY, 4); }

    @JavascriptInterface
    public void setDensity(int n) {
        prefs.putInt(DesktopPrefs.KEY_DENSITY, Math.max(2, Math.min(6, n)));
        notifyChanged();
    }

    @JavascriptInterface
    public String getTheme() { return prefs.get(DesktopPrefs.KEY_THEME, "dark"); }

    @JavascriptInterface
    public void setTheme(String theme) {
        prefs.put(DesktopPrefs.KEY_THEME, theme == null ? "dark" : theme);
        notifyChanged();
    }

    @JavascriptInterface
    public String getLabelSize() { return prefs.get(DesktopPrefs.KEY_LABEL_SIZE, "normal"); }

    @JavascriptInterface
    public void setLabelSize(String size) {
        prefs.put(DesktopPrefs.KEY_LABEL_SIZE, size == null ? "normal" : size);
        notifyChanged();
    }

    /** 设置图标顺序：传入 bundle id 的 JSON 数组字符串。 */
    @JavascriptInterface
    public void setOrder(String jsonArray) {
        try {
            prefs.putArray(DesktopPrefs.KEY_ORDER, new JSONArray(jsonArray));
            notifyChanged();
        } catch (JSONException ignored) {}
    }

    @JavascriptInterface
    public String getOrder() { return prefs.getArray(DesktopPrefs.KEY_ORDER).toString(); }

    @JavascriptInterface
    public void setHidden(String jsonArray) {
        try {
            prefs.putArray(DesktopPrefs.KEY_HIDDEN, new JSONArray(jsonArray));
            notifyChanged();
        } catch (JSONException ignored) {}
    }

    @JavascriptInterface
    public String getHidden() { return prefs.getArray(DesktopPrefs.KEY_HIDDEN).toString(); }

    /** 重置为默认。 */
    @JavascriptInterface
    public void reset() {
        prefs.put(DesktopPrefs.KEY_WALLPAPER, "ocean");
        prefs.putInt(DesktopPrefs.KEY_DENSITY, 4);
        prefs.put(DesktopPrefs.KEY_THEME, "dark");
        prefs.put(DesktopPrefs.KEY_LABEL_SIZE, "normal");
        prefs.putArray(DesktopPrefs.KEY_ORDER, new JSONArray());
        prefs.putArray(DesktopPrefs.KEY_HIDDEN, new JSONArray());
        notifyChanged();
    }

    /** 选择自定义壁纸文件：用系统文件选择器，结果由 Activity 的 onActivityResult 写回。 */
    @JavascriptInterface
    public void pickWallpaper() {
        // 通过主线程发消息让 Activity 打开文件选择器
        if (listener instanceof ActivityBridge)
            ((ActivityBridge) listener).requestWallpaperFile();
    }

    /** Activity 实现的扩展接口，用于文件选择等需要 Activity 参与的操作。 */
    public interface ActivityBridge extends OnDesktopChangeListener {
        void requestWallpaperFile();
    }
}
