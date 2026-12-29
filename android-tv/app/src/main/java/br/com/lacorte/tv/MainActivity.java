package br.com.lacorte.tv;
import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.view.View;
import android.view.WindowManager;
import android.webkit.JavascriptInterface;
import android.webkit.WebChromeClient;
import android.webkit.WebResourceRequest;
import android.webkit.WebView;
import android.webkit.WebViewClient;
import android.widget.Toast;

public class MainActivity extends Activity {
 private static final String HOME="https://socortes5555-sudo.github.io/LACORTE-AUTOATENDIMENTO-/painel-tv/";
 private WebView web;
 private boolean trusted(Uri u){return "https".equals(u.getScheme()) && "socortes5555-sudo.github.io".equals(u.getHost()) && u.getPath()!=null && u.getPath().startsWith("/LACORTE-AUTOATENDIMENTO-/painel-tv/");}
 public final class TvBridge {
  @JavascriptInterface public void openYouTubeMusic(){runOnUiThread(()->{
   String[] packages={"com.google.android.apps.youtube.music","com.google.android.youtube.tv","com.google.android.youtube"};
   for(String p:packages){Intent i=getPackageManager().getLaunchIntentForPackage(p);if(i!=null){try{startActivity(i);return;}catch(Exception ignored){}}}
   try{startActivity(new Intent(Intent.ACTION_VIEW,Uri.parse("https://music.youtube.com/")));}catch(Exception e){Toast.makeText(MainActivity.this,"Instale o YouTube Music na TV para usar esta opção.",Toast.LENGTH_LONG).show();}
  });}
 }
 @Override public void onCreate(Bundle b){super.onCreate(b);getWindow().addFlags(WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON);immersive();web=new WebView(this);web.setBackgroundColor(0xFF090909);web.setFocusable(true);web.setFocusableInTouchMode(true);
  web.getSettings().setJavaScriptEnabled(true);web.getSettings().setDomStorageEnabled(true);web.getSettings().setMediaPlaybackRequiresUserGesture(false);web.getSettings().setAllowFileAccess(false);web.getSettings().setAllowContentAccess(false);web.getSettings().setMixedContentMode(android.webkit.WebSettings.MIXED_CONTENT_NEVER_ALLOW);
  web.addJavascriptInterface(new TvBridge(),"LaCorteTV");web.setWebChromeClient(new WebChromeClient());web.setWebViewClient(new WebViewClient(){@Override public boolean shouldOverrideUrlLoading(WebView v,WebResourceRequest r){Uri u=r.getUrl();if(trusted(u))return false;if("https".equals(u.getScheme())&&"music.youtube.com".equals(u.getHost())){new TvBridge().openYouTubeMusic();return true;}return true;}});
  setContentView(web);web.loadUrl(HOME);
 }
 private void immersive(){getWindow().getDecorView().setSystemUiVisibility(View.SYSTEM_UI_FLAG_FULLSCREEN|View.SYSTEM_UI_FLAG_HIDE_NAVIGATION|View.SYSTEM_UI_FLAG_IMMERSIVE_STICKY|View.SYSTEM_UI_FLAG_LAYOUT_STABLE|View.SYSTEM_UI_FLAG_LAYOUT_HIDE_NAVIGATION|View.SYSTEM_UI_FLAG_LAYOUT_FULLSCREEN);}
 @Override public void onWindowFocusChanged(boolean f){super.onWindowFocusChanged(f);if(f)immersive();}
 @Override public void onBackPressed(){if(web!=null&&web.canGoBack())web.goBack();else super.onBackPressed();}
 @Override protected void onDestroy(){if(web!=null){web.removeJavascriptInterface("LaCorteTV");web.destroy();web=null;}super.onDestroy();}
}
