package br.com.lacorte.tv;

import android.app.Activity;
import android.app.AlertDialog;
import android.app.DownloadManager;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.os.Environment;
import android.os.Build;
import android.provider.Settings;
import androidx.core.content.FileProvider;
import org.json.JSONObject;
import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import android.content.Intent;
import android.database.Cursor;
import android.graphics.Color;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.media.MediaPlayer;
import android.net.Uri;
import android.os.Bundle;
import android.provider.OpenableColumns;
import android.view.Gravity;
import android.view.View;
import android.view.ViewGroup;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.ScrollView;
import android.widget.SeekBar;
import android.widget.TextView;
import java.util.ArrayList;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

public class MainActivity extends Activity {
    private static final String HOME = "https://socortes5555-sudo.github.io/LACORTE-AUTOATENDIMENTO-/painel-tv/?v=1.2.0";
    private static final int PICK_AUDIO = 701;
    private static final int UPDATE_PERMISSION_REQUEST = 702;
    private static final String RELEASE_API = "https://api.github.com/repos/socortes5555-sudo/LACORTE-AUTOATENDIMENTO-/releases/latest";
    private static final String APK_URL = "https://github.com/socortes5555-sudo/LACORTE-AUTOATENDIMENTO-/releases/latest/download/LaCorte-TV.apk";
    private long updateDownloadId = -1;
    private boolean installWhenAllowed = false;
    private BroadcastReceiver updateReceiver;
    private FrameLayout root;
    private WebView queueWeb;
    private LinearLayout musicPanel, trackList;
    private TextView nowPlaying, playbackStatus, playPause, volumeValue, chooseButton, closeButton, previousButton, nextButton;
    private SeekBar volumeSeek;
    private float musicVolume = 0.75f;
    private final ArrayList<Uri> tracks = new ArrayList<>();
    private final ArrayList<String> trackNames = new ArrayList<>();
    private MediaPlayer player;
    private int currentTrack = -1;
    private boolean musicVisible = false;

    private boolean isQueueUrl(Uri uri) {
        return "https".equals(uri.getScheme()) && "socortes5555-sudo.github.io".equals(uri.getHost())
                && uri.getPath() != null && uri.getPath().startsWith("/LACORTE-AUTOATENDIMENTO-/painel-tv/");
    }

    public final class TvBridge {
        @JavascriptInterface public void openMusicPanel() { runOnUiThread(() -> showMusicPanel()); }
        @JavascriptInterface public void closeMusicPanel() { runOnUiThread(() -> hideMusicPanel()); }
    }

    @Override public void onCreate(Bundle state) {
        super.onCreate(state);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);
        immersive();
        root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);
        queueWeb = new WebView(this);
        queueWeb.setBackgroundColor(Color.rgb(8,8,8));
        configureWebView(queueWeb);
        queueWeb.addJavascriptInterface(new TvBridge(), "LaCorteTV");
        queueWeb.setWebViewClient(new WebViewClient() {
            @Override public boolean shouldOverrideUrlLoading(WebView view, WebResourceRequest request) {
                return !isQueueUrl(request.getUrl());
            }
        });
        root.addView(queueWeb, new FrameLayout.LayoutParams(-1,-1));
        buildMusicPanel();
        root.addView(musicPanel, musicPanelParams());
        musicPanel.setVisibility(View.GONE);
        setContentView(root);
        registerUpdateReceiver();
        queueWeb.loadUrl(HOME);
        checkForUpdate();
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

    private int dp(float v) { return (int)(v * getResources().getDisplayMetrics().density + .5f); }
    private GradientDrawable shape(int color, int stroke) {
        GradientDrawable d = new GradientDrawable();
        d.setColor(color); d.setCornerRadius(dp(14)); d.setStroke(dp(1),stroke); return d;
    }
    private TextView text(String value, int size, int color, boolean bold) {
        TextView t = new TextView(this);
        t.setText(value); t.setTextSize(size); t.setTextColor(color);
        t.setTypeface(Typeface.create("sans-serif", bold ? Typeface.BOLD : Typeface.NORMAL));
        t.setGravity(Gravity.CENTER_VERTICAL); return t;
    }
    private TextView action(String value) {
        TextView t = text(value,13,Color.BLACK,true);
        t.setGravity(Gravity.CENTER); t.setPadding(dp(14),dp(11),dp(14),dp(11));
        t.setBackground(shape(Color.rgb(255,106,0),Color.rgb(255,106,0)));
        t.setFocusable(true); t.setFocusableInTouchMode(true); t.setClickable(true);
        t.setOnFocusChangeListener((v, focused) -> {
            t.setBackground(shape(focused ? Color.WHITE : Color.rgb(255,106,0), Color.rgb(255,106,0)));
            t.setTextColor(Color.BLACK);
        });
        return t;
    }
    private FrameLayout.LayoutParams musicPanelParams() {
        int width = (int)(getResources().getDisplayMetrics().widthPixels * .48f);
        return new FrameLayout.LayoutParams(width,-1,Gravity.END);
    }

    private void buildMusicPanel() {
        musicPanel = new LinearLayout(this);
        musicPanel.setOrientation(LinearLayout.VERTICAL);
        musicPanel.setPadding(dp(16),dp(12),dp(16),dp(12));
        musicPanel.setBackground(shape(Color.rgb(13,13,13),Color.rgb(255,106,0)));
        musicPanel.setElevation(dp(20));

        LinearLayout header = new LinearLayout(this);
        header.setGravity(Gravity.CENTER_VERTICAL);
        header.setOrientation(LinearLayout.HORIZONTAL);
        TextView title = text("♫  MÚSICA DA LACORTE",17,Color.WHITE,true);
        header.addView(title,new LinearLayout.LayoutParams(0,dp(42),1));
        closeButton = action("FECHAR  ✕");
        closeButton.setOnClickListener(v -> hideMusicPanel());
        header.addView(closeButton);
        musicPanel.addView(header);

        TextView info = text("PENDRIVE USB  •  A FILA CONTINUA RODANDO",10,Color.WHITE,true);
        info.setPadding(0,0,0,dp(10));
        musicPanel.addView(info);

        chooseButton = action("＋  ABRIR MÚSICAS DO PENDRIVE");
        chooseButton.setGravity(Gravity.CENTER);
        chooseButton.setOnClickListener(v -> chooseAudioFiles());
        musicPanel.addView(chooseButton,new LinearLayout.LayoutParams(-1,dp(48)));

        nowPlaying = text("Nenhuma música selecionada",13,Color.WHITE,true);
        nowPlaying.setPadding(dp(4),dp(12),dp(4),dp(2));
        musicPanel.addView(nowPlaying);
        playbackStatus = text("Escolha arquivos de áudio no pendrive para começar.",10,Color.LTGRAY,false);
        musicPanel.addView(playbackStatus);

        LinearLayout controls = new LinearLayout(this);
        controls.setGravity(Gravity.CENTER);
        controls.setPadding(0,dp(8),0,dp(8));
        previousButton = action("◀  ANTERIOR");
        previousButton.setOnClickListener(v -> playTrack(currentTrack - 1));
        playPause = action("▶  TOCAR");
        playPause.setOnClickListener(v -> togglePlayback());
        nextButton = action("PRÓXIMA  ▶");
        nextButton.setOnClickListener(v -> playTrack(currentTrack + 1));
        controls.addView(previousButton);
        LinearLayout.LayoutParams pp = new LinearLayout.LayoutParams(0,dp(44),1);
        pp.setMargins(dp(5),0,dp(5),0);
        controls.addView(playPause,pp);
        controls.addView(nextButton);
        musicPanel.addView(controls);

        LinearLayout volumeRow = new LinearLayout(this);
        volumeRow.setGravity(Gravity.CENTER_VERTICAL);
        volumeRow.setPadding(dp(4),dp(2),dp(4),dp(8));
        TextView volumeTitle = text("VOLUME",10,Color.WHITE,true);
        volumeRow.addView(volumeTitle,new LinearLayout.LayoutParams(dp(58),dp(36)));
        volumeSeek = new SeekBar(this);
        volumeSeek.setMax(100);
        volumeSeek.setProgress(75);
        volumeSeek.setProgressTintList(android.content.res.ColorStateList.valueOf(Color.rgb(255,106,0)));
        volumeSeek.setThumbTintList(android.content.res.ColorStateList.valueOf(Color.rgb(255,106,0)));
        volumeRow.addView(volumeSeek,new LinearLayout.LayoutParams(0,dp(36),1));
        volumeValue = text("75%",11,Color.WHITE,true);
        volumeValue.setGravity(Gravity.RIGHT | Gravity.CENTER_VERTICAL);
        volumeRow.addView(volumeValue,new LinearLayout.LayoutParams(dp(42),dp(36)));
        volumeSeek.setOnSeekBarChangeListener(new SeekBar.OnSeekBarChangeListener(){
            @Override public void onProgressChanged(SeekBar seekBar,int progress,boolean fromUser){
                musicVolume=progress/100f;
                volumeValue.setText(progress+"%");
                if(player!=null)try{player.setVolume(musicVolume,musicVolume);}catch(Exception ignored){}
            }
            @Override public void onStartTrackingTouch(SeekBar seekBar){}
            @Override public void onStopTrackingTouch(SeekBar seekBar){}
        });
        musicPanel.addView(volumeRow);

        TextView listTitle = text("SUAS MÚSICAS",11,Color.rgb(255,106,0),true);
        listTitle.setPadding(dp(3),dp(4),0,dp(6));
        musicPanel.addView(listTitle);

        ScrollView scroll = new ScrollView(this);
        trackList = new LinearLayout(this);
        trackList.setOrientation(LinearLayout.VERTICAL);
        scroll.setFocusable(false);
        scroll.setFocusableInTouchMode(false);
        trackList.setFocusable(false);
        scroll.setDescendantFocusability(ViewGroup.FOCUS_AFTER_DESCENDANTS);
        scroll.addView(trackList);
        musicPanel.addView(scroll,new LinearLayout.LayoutParams(-1,0,1));

        TextView footer = text("A música toca aqui. O painel da fila permanece ativo.",9,Color.GRAY,false);
        footer.setGravity(Gravity.CENTER);
        footer.setPadding(0,dp(8),0,0);
        musicPanel.addView(footer);
    }

    private void chooseAudioFiles() {
        Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
        intent.addCategory(Intent.CATEGORY_OPENABLE);
        intent.setType("audio/*");
        intent.putExtra(Intent.EXTRA_ALLOW_MULTIPLE,true);
        intent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_GRANT_PERSISTABLE_URI_PERMISSION);
        try { startActivityForResult(intent,PICK_AUDIO); }
        catch (Exception e) { playbackStatus.setText("Não foi possível abrir o seletor de arquivos USB."); }
    }


    // Checks the latest GitHub Release. Installation always remains under Android's control.
    private void checkForUpdate() {
        new Thread(() -> {
            HttpURLConnection connection = null;
            try {
                connection = (HttpURLConnection) new URL(RELEASE_API).openConnection();
                connection.setConnectTimeout(8000);
                connection.setReadTimeout(8000);
                connection.setRequestProperty("Accept", "application/vnd.github+json");
                connection.setRequestProperty("User-Agent", "LaCorte-TV");
                BufferedReader reader = new BufferedReader(new InputStreamReader(connection.getInputStream()));
                StringBuilder body = new StringBuilder();
                String line;
                while ((line = reader.readLine()) != null) body.append(line);
                reader.close();
                JSONObject release = new JSONObject(body.toString());
                String tag = release.optString("tag_name", "");
                String installed = getPackageManager().getPackageInfo(getPackageName(), 0).versionName;
                if (isNewerVersion(tag, installed)) runOnUiThread(() -> showUpdateDialog(tag));
            } catch (Exception ignored) {
                // No network or no published release: the queue keeps working normally.
            } finally {
                if (connection != null) connection.disconnect();
            }
        }).start();
    }

    private boolean isNewerVersion(String remoteTag, String installedVersion) {
        int[] remote = versionParts(remoteTag);
        int[] local = versionParts(installedVersion);
        if (remote == null || local == null) return false;
        for (int i = 0; i < 3; i++) {
            if (remote[i] != local[i]) return remote[i] > local[i];
        }
        return false;
    }

    private int[] versionParts(String value) {
        Matcher matcher = Pattern.compile("(\\\\d+)\\\\.(\\\\d+)\\\\.(\\\\d+)").matcher(value);
        if (!matcher.find()) return null;
        try { return new int[]{Integer.parseInt(matcher.group(1)), Integer.parseInt(matcher.group(2)), Integer.parseInt(matcher.group(3))}; }
        catch (Exception e) { return null; }
    }

    private void showUpdateDialog(String tag) {
        if (isFinishing()) return;
        new AlertDialog.Builder(this)
                .setTitle("Atualização LaCorte TV")
                .setMessage("Há uma nova versão (" + tag + "). Deseja baixar e abrir o instalador do Android?")
                .setNegativeButton("Depois", (dialog, which) -> dialog.dismiss())
                .setPositiveButton("Atualizar", (dialog, which) -> downloadUpdate())
                .setCancelable(true).show();
    }

    private void downloadUpdate() {
        try {
            DownloadManager.Request request = new DownloadManager.Request(Uri.parse(APK_URL));
            request.setTitle("LaCorte TV — atualização");
            request.setDescription("Baixando a nova versão do painel.");
            request.setMimeType("application/vnd.android.package-archive");
            request.setNotificationVisibility(DownloadManager.Request.VISIBILITY_VISIBLE_NOTIFY_COMPLETED);
            request.setDestinationInExternalFilesDir(this, Environment.DIRECTORY_DOWNLOADS, "LaCorte-TV-update.apk");
            DownloadManager manager = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
            updateDownloadId = manager.enqueue(request);
        } catch (Exception e) {
            new AlertDialog.Builder(this).setMessage("Não foi possível iniciar o download da atualização.")
                    .setPositiveButton("OK", null).show();
        }
    }

    private void registerUpdateReceiver() {
        updateReceiver = new BroadcastReceiver() {
            @Override public void onReceive(Context context, Intent intent) {
                if (!DownloadManager.ACTION_DOWNLOAD_COMPLETE.equals(intent.getAction())) return;
                long id = intent.getLongExtra(DownloadManager.EXTRA_DOWNLOAD_ID, -1);
                if (id != updateDownloadId) return;
                DownloadManager manager = (DownloadManager) getSystemService(DOWNLOAD_SERVICE);
                DownloadManager.Query query = new DownloadManager.Query().setFilterById(id);
                android.database.Cursor cursor = manager.query(query);
                try {
                    if (cursor == null || !cursor.moveToFirst()
                            || cursor.getInt(cursor.getColumnIndexOrThrow(DownloadManager.COLUMN_STATUS))
                            != DownloadManager.STATUS_SUCCESSFUL) {
                        new AlertDialog.Builder(MainActivity.this).setMessage("O download da atualização falhou.")
                                .setPositiveButton("OK", null).show();
                        return;
                    }
                } finally { if (cursor != null) cursor.close(); }
                installWhenAllowed = true;
                continueInstall();
            }
        };
        IntentFilter filter = new IntentFilter(DownloadManager.ACTION_DOWNLOAD_COMPLETE);
        if (Build.VERSION.SDK_INT >= 33) registerReceiver(updateReceiver, filter, Context.RECEIVER_NOT_EXPORTED);
        else registerReceiver(updateReceiver, filter);
    }

    private void continueInstall() {
        if (!installWhenAllowed) return;
        if (Build.VERSION.SDK_INT >= 26 && !getPackageManager().canRequestPackageInstalls()) {
            Intent settings = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES,
                    Uri.parse("package:" + getPackageName()));
            startActivityForResult(settings, UPDATE_PERMISSION_REQUEST);
            return;
        }
        try {
            java.io.File apk = new java.io.File(getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS), "LaCorte-TV-update.apk");
            Uri apkUri = FileProvider.getUriForFile(this, getPackageName() + ".provider", apk);
            Intent install = new Intent(Intent.ACTION_VIEW);
            install.setDataAndType(apkUri, "application/vnd.android.package-archive");
            install.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
            startActivity(install);
            installWhenAllowed = false;
        } catch (Exception e) {
            new AlertDialog.Builder(this).setMessage("Não foi possível abrir o instalador do Android.")
                    .setPositiveButton("OK", null).show();
        }
    }

    @Override protected void onResume() {
        super.onResume();
        if (installWhenAllowed) continueInstall();
    }

    @Override protected void onActivityResult(int requestCode, int resultCode, Intent data) {
        super.onActivityResult(requestCode, resultCode, data);
        if (requestCode == UPDATE_PERMISSION_REQUEST) {
            if (Build.VERSION.SDK_INT < 26 || getPackageManager().canRequestPackageInstalls()) continueInstall();
            else installWhenAllowed = false;
            return;
        }
        if (requestCode != PICK_AUDIO || resultCode != RESULT_OK || data == null) return;
        int added = 0;
        try {
            if (data.getClipData() != null) {
                for (int i=0;i<data.getClipData().getItemCount();i++) {
                    Uri uri=data.getClipData().getItemAt(i).getUri();
                    addTrack(uri); added++;
                }
            } else if (data.getData()!=null) {
                addTrack(data.getData()); added++;
            }
        } catch (Exception e) {
            playbackStatus.setText("Erro ao acessar o arquivo. Verifique o pendrive.");
        }
        renderTracks();
        if (added>0) {
            playbackStatus.setText(added+" arquivo(s) adicionado(s). Selecione uma faixa para tocar.");
            if (currentTrack < 0 && !tracks.isEmpty()) playTrack(0);
            trackList.post(() -> {
                if (trackList.getChildCount() > 0) trackList.getChildAt(0).requestFocus();
                else if (chooseButton != null) chooseButton.requestFocus();
            });
        } else if (chooseButton != null) {
            chooseButton.post(() -> chooseButton.requestFocus());
        }
    }

    private void addTrack(Uri uri) {
        try { getContentResolver().takePersistableUriPermission(uri,Intent.FLAG_GRANT_READ_URI_PERMISSION); }
        catch (Exception ignored) {}
        if (tracks.contains(uri)) return;
        String name = "Faixa de áudio";
        Cursor c = getContentResolver().query(uri,null,null,null,null);
        if (c != null) {
            try { if (c.moveToFirst()) {
                int ix=c.getColumnIndex(OpenableColumns.DISPLAY_NAME);
                if (ix>=0) name=c.getString(ix);
            }} finally { c.close(); }
        }
        tracks.add(uri); trackNames.add(name);
    }

    private void renderTracks() {
        trackList.removeAllViews();
        if (tracks.isEmpty()) {
            TextView empty=text("Nenhuma faixa carregada. Use o botão acima para procurar no USB.",12,Color.LTGRAY,false);
            empty.setPadding(dp(8),dp(16),dp(8),dp(16)); trackList.addView(empty); return;
        }
        for (int i=0;i<tracks.size();i++) {
            final int index=i;
            TextView row=text((i==currentTrack?"♫  ":"♪  ")+trackNames.get(i),12,
                    i==currentTrack?Color.rgb(255,145,65):Color.WHITE,i==currentTrack);
            row.setPadding(dp(12),dp(12),dp(8),dp(12));
            row.setBackground(shape(i==currentTrack?Color.rgb(35,35,35):Color.rgb(24,24,24),Color.rgb(55,45,38)));
            row.setFocusable(true); row.setFocusableInTouchMode(true); row.setClickable(true);
            row.setOnFocusChangeListener((v, focused) -> {
                row.setBackground(shape(focused ? Color.rgb(255,106,0) : (index==currentTrack ? Color.rgb(35,35,35) : Color.rgb(24,24,24)),
                        focused ? Color.WHITE : Color.rgb(55,45,38)));
                row.setTextColor(focused ? Color.BLACK : (index==currentTrack ? Color.rgb(255,145,65) : Color.WHITE));
            });
            row.setOnClickListener(v -> playTrack(index));
            LinearLayout.LayoutParams lp=new LinearLayout.LayoutParams(-1,dp(48));
            lp.setMargins(0,0,0,dp(5)); trackList.addView(row,lp);
        }
    }

    private void playTrack(int index) {
        if (tracks.isEmpty()) { playbackStatus.setText("Conecte o pendrive e escolha suas músicas."); return; }
        if (index<0) index=tracks.size()-1;
        if (index>=tracks.size()) index=0;
        currentTrack=index;
        releasePlayer();
        nowPlaying.setText(trackNames.get(index));
        playbackStatus.setText("Carregando áudio...");
        playPause.setText("Ⅱ  PAUSAR");
        renderTracks();
        try {
            player=new MediaPlayer();
            player.setVolume(musicVolume,musicVolume);
            player.setOnPreparedListener(mp -> {
                mp.start();
                playbackStatus.setText("REPRODUZINDO  •  A FILA SEGUE NORMAL");
                playPause.setText("Ⅱ  PAUSAR");
            });
            player.setOnCompletionListener(mp -> playTrack(currentTrack+1));
            player.setOnErrorListener((mp,what,extra) -> {
                playbackStatus.setText("Não foi possível reproduzir este arquivo de áudio.");
                playPause.setText("▶  TOCAR"); return true;
            });
            player.setDataSource(this,tracks.get(index));
            player.prepareAsync();
        } catch (Exception e) {
            playbackStatus.setText("Formato não suportado ou arquivo indisponível.");
            playPause.setText("▶  TOCAR");
        }
    }

    private void togglePlayback() {
        if (player==null) { if (!tracks.isEmpty()) playTrack(currentTrack<0?0:currentTrack); return; }
        try {
            if (player.isPlaying()) {
                player.pause(); playPause.setText("▶  TOCAR"); playbackStatus.setText("PAUSADO");
            } else {
                player.start(); playPause.setText("Ⅱ  PAUSAR"); playbackStatus.setText("REPRODUZINDO  •  A FILA SEGUE NORMAL");
            }
        } catch (Exception ignored) {}
    }
    private void releasePlayer() {
        if (player!=null) { try { player.stop(); } catch(Exception ignored) {} player.release(); player=null; }
    }
    private void showMusicPanel() {
        musicVisible=true;
        musicPanel.setVisibility(View.VISIBLE);
        musicPanel.bringToFront();
        musicPanel.setFocusable(false);
        musicPanel.setDescendantFocusability(ViewGroup.FOCUS_AFTER_DESCENDANTS);
        chooseButton.post(() -> {
            if (musicVisible && chooseButton != null) chooseButton.requestFocus();
        });
    }
    private void hideMusicPanel() {
        musicVisible=false; musicPanel.setVisibility(View.GONE); queueWeb.setFocusable(true); queueWeb.requestFocus();
    }
    private void immersive() {
        getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN
                | View.SYSTEM_UI_FLAG_HIDE_NAVIGATION | View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY
                | View.SYSTEM_UI_FLAG_LAYOUT_STABLE | View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION
                | View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);
    }
    @Override public void onWindowFocusChanged(boolean focused) { super.onWindowFocusChanged(focused); if(focused) immersive(); }
    @Override public void onBackPressed() {
        if (musicVisible) { hideMusicPanel(); return; }
        if (queueWeb!=null && queueWeb.canGoBack()) { queueWeb.goBack(); return; }
        super.onBackPressed();
    }
    @Override protected void onDestroy() {
        releasePlayer();
        if (updateReceiver != null) { try { unregisterReceiver(updateReceiver); } catch (Exception ignored) {} updateReceiver = null; }
        if(queueWeb!=null){queueWeb.removeJavascriptInterface("LaCorteTV");queueWeb.destroy();queueWeb=null;}
        super.onDestroy();
    }
}
