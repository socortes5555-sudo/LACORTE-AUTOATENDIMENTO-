package br.com.lacorte.tv;

import android.app.Activity;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Bundle;
import android.view.Gravity;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

public class MainActivity extends Activity {
    private static final String HOME = "https://socortes5555-sudo.github.io/LACORTE-AUTOATENDIMENTO-/painel-tv/";
    private FrameLayout root;
    private WebView queueWeb;
    private WebView musicWeb;
    private LinearLayout musicPanel;
    private boolean musicVisible = false;

    private boolean isQueueUrl(android.net.Uri uri) {
        return "https".equals(uri.getScheme())
                && "socortes5555-sudo.github.io".equals(uri.getHost())
                && uri.getPath() != null
                && uri.getPath().startsWith("/LACORTE-AUTOATENDIMENTO-/painel-tv/");
    }

    private boolean isMusicHost(android.net.Uri uri) {
        String host = uri.getHost();
        if (host == null) return false;
        return host.equals("music.youtube.com")
                || host.equals("www.youtube.com")
                || host.equals("youtube.com")
                || host.equals("accounts.google.com")
                || host.equals("consent.youtube.com")
                || host.equals("www.google.com")
                || host.equals("google.com");
    }

    public final class TvBridge {
        @JavascriptInterface
        public void openMusicPanel() {
            runOnUiThread(() -> showMusicPanel());
        }
        @JavascriptInterface
        public void closeMusicPanel() {
            runOnUiThread(() -> hideMusicPanel());
        }
    }

    @Override
    public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        immersive();

        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        queueWeb = new WebView(this);
        queueWeb.setBackgroundColor(Color.rgb(8, 8, 8));
        configureWebView(queueWeb);
        queueWeb.addJavascriptInterface(new TvBridge(), "LaCorteTV");
        queueWeb.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !isQueueUrl(request.getUrl());
            }
        });
        root.addView(queueWeb, new FrameLayout.LayoutParams(
                FrameLayout.LayoutParams.MATCH_PARENT,
                FrameLayout.LayoutParams.MATCH_PARENT
        ));

        buildMusicPanel();
        root.addView(musicPanel, musicPanelParams());
        musicPanel.setVisibility(View.GONE);

        setContentView(root);
        queueWeb.loadUrl(HOME);
    }

    private void configureWebView(WebView view) {
        view.setFocusable(true);
        view.setFocusableInTouchMode(true);
        view.getSettings().setJavaScriptEnabled(true);
        view.getSettings().setDomStorageEnabled(true);
        view.getSettings().setMediaPlaybackRequiresUserGesture(false);
        view.getSettings().setAllowFileAccess(false);
        view.getSettings().setAllowContentAccess(false);
        view.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
        view.setWebChromeClient(new WebChromeClient());
    }

    private FrameLayout.LayoutParams musicPanelParams() {
        int width = (int) (getResources().getDisplayMetrics().widthPixels * 0.69f);
        FrameLayout.LayoutParams params = new FrameLayout.LayoutParams(
                width, FrameLayout.LayoutParams.MATCH_PARENT, Gravity.END
        );
        params.setMargins(0, 0, 0, 0);
        return params;
    }

    private GradientDrawable roundedBackground(int color, int stroke) {
        GradientDrawable shape = new GradientDrawable();
        shape.setColor(color);
        shape.setCornerRadius(dp(18));
        shape.setStroke(dp(1), stroke);
        return shape;
    }

    private int dp(float value) {
        return (int) (value * getResources().getDisplayMetrics().density + 0.5f);
    }

    private TextView label(String text, int size, int color, boolean bold) {
        TextView view = new TextView(this);
        view.setText(text);
        view.setTextColor(color);
        view.setTextSize(size);
        view.setGravity(Gravity.CENTER_VERTICAL);
        view.setTypeface(Typeface.create("sans-serif", bold ? Typeface.BOLD : Typeface.NORMAL));
        return view;
    }

    private void buildMusicPanel() {
        musicPanel = new LinearLayout(this);
        musicPanel.setOrientation(LinearLayout.VERTICAL);
        musicPanel.setBackgroundColor(Color.rgb(12, 12, 12));
        musicPanel.setElevation(dp(18));

        LinearLayout top = new LinearLayout(this);
        top.setOrientation(LinearLayout.HORIZONTAL);
        top.setGravity(Gravity.CENTER_VERTICAL);
        top.setPadding(dp(20), dp(10), dp(16), dp(10));
        top.setBackgroundColor(Color.rgb(27, 19, 14));

        LinearLayout titleBox = new LinearLayout(this);
        titleBox.setOrientation(LinearLayout.VERTICAL);
        TextView title = label("MÚSICA AMBIENTE", 18, Color.WHITE, true);
        TextView subtitle = label("LA CORTE BARBEARIA  •  A FILA CONTINUA ATIVA", 10, Color.rgb(190, 160, 139), true);
        titleBox.addView(title);
        titleBox.addView(subtitle);
        top.addView(titleBox, new LinearLayout.LayoutParams(0, LinearLayout.LayoutParams.WRAP_CONTENT, 1));

        TextView close = label("✕  VOLTAR À FILA", 13, Color.BLACK, true);
        close.setGravity(Gravity.CENTER);
        close.setPadding(dp(18), dp(12), dp(18), dp(12));
        close.setBackground(roundedBackground(Color.rgb(255, 129, 40), Color.rgb(255, 160, 90)));
        close.setFocusable(true);
        close.setOnClickListener(v -> hideMusicPanel());
        top.addView(close, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.WRAP_CONTENT, LinearLayout.LayoutParams.WRAP_CONTENT
        ));

        musicPanel.addView(top, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, dp(76)
        ));

        musicWeb = new WebView(this);
        musicWeb.setBackgroundColor(Color.BLACK);
        configureWebView(musicWeb);
        musicWeb.setWebViewClient(new WebViewClient() {
            @Override
            public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !isMusicHost(request.getUrl());
            }
        });
        musicPanel.addView(musicWeb, new LinearLayout.LayoutParams(
                LinearLayout.LayoutParams.MATCH_PARENT, 0, 1
        ));
    }

    private void showMusicPanel() {
        if (musicVisible) {
            musicPanel.bringToFront();
            return;
        }
        musicVisible = true;
        musicPanel.setVisibility(View.VISIBLE);
        musicPanel.bringToFront();
        if (musicWeb.getUrl() == null) {
            musicWeb.loadUrl("https://music.youtube.com/");
        }
        musicWeb.requestFocus();
    }

    private void hideMusicPanel() {
        if (!musicVisible) return;
        musicVisible = false;
        musicPanel.setVisibility(View.GONE);
        queueWeb.requestFocus();
    }

    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(
                View.SYSTEM_UI_FLAG_FULLSCREEN
                        | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                        | View.SYSTEM_UI_FLAG_LAYOUT_STABLE
                        | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                        | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN
        );
    }

    @Override
    public void onWindowFocusChanged(boolean focused) {
        super.onWindowFocusChanged(focused);
        if (focused) immersive();
    }

    @Override
    public void onBackPressed() {
        if (musicVisible) {
            if (musicWeb != null && musicWeb.canGoBack()) musicWeb.goBack();
            else hideMusicPanel();
            return;
        }
        if (queueWeb != null && queueWeb.canGoBack()) {
            queueWeb.goBack();
            return;
        }
        super.onBackPressed();
    }

    @Override
    protected void onDestroy() {
        if (musicWeb != null) {
            musicWeb.stopLoading();
            musicWeb.destroy();
            musicWeb = null;
        }
        if (queueWeb != null) {
            queueWeb.removeJavascriptInterface("LaCorteTV");
            queueWeb.destroy();
            queueWeb = null;
        }
        super.onDestroy();
    }
}
