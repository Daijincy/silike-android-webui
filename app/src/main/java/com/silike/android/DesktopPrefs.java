package com.silike.android;

import android.content.Context;
import android.content.SharedPreferences;

import org.json.JSONArray;
import org.json.JSONException;
import org.json.JSONObject;

/** 桌面自定义的持久化存储：壁纸、图标顺序、密度、主题、隐藏应用。 */
public class DesktopPrefs {
    private final SharedPreferences sp;

    public static final String KEY_WALLPAPER = "wallpaper";      // 壁纸：内置主题名或自定义文件路径
    public static final String KEY_ORDER = "icon_order";         // JSONArray，bundle id 的顺序
    public static final String KEY_DENSITY = "grid_density";     // 每行图标数 3/4/5
    public static final String KEY_THEME = "theme";              // dark / light / ocean
    public static final String KEY_HIDDEN = "hidden_apps";       // JSONArray，隐藏的 bundle id
    public static final String KEY_LABEL_SIZE = "label_size";    // small / normal / large

    public DesktopPrefs(Context c) {
        sp = c.getSharedPreferences("silike_desktop", Context.MODE_PRIVATE);
    }

    public String get(String key, String def) { return sp.getString(key, def); }
    public void put(String key, String value) { sp.edit().putString(key, value).apply(); }
    public int getInt(String key, int def) { return sp.getInt(key, def); }
    public void putInt(String key, int value) { sp.edit().putInt(key, value).apply(); }

    public JSONArray getArray(String key) {
        try {
            String s = sp.getString(key, "[]");
            return new JSONArray(s == null ? "[]" : s);
        } catch (JSONException e) {
            return new JSONArray();
        }
    }

    public void putArray(String key, JSONArray arr) {
        sp.edit().putString(key, arr.toString()).apply();
    }

    /** 导出全部设置为一个 JSON，供 JS 一次性读取。 */
    public JSONObject snapshot() {
        JSONObject o = new JSONObject();
        try {
            o.put(KEY_WALLPAPER, get(KEY_WALLPAPER, "ocean"));
            o.put(KEY_ORDER, getArray(KEY_ORDER));
            o.put(KEY_DENSITY, getInt(KEY_DENSITY, 4));
            o.put(KEY_THEME, get(KEY_THEME, "dark"));
            o.put(KEY_HIDDEN, getArray(KEY_HIDDEN));
            o.put(KEY_LABEL_SIZE, get(KEY_LABEL_SIZE, "normal"));
        } catch (JSONException ignored) {}
        return o;
    }
}
