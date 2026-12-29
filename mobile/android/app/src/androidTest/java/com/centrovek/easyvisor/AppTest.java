package com.centrovek.easyvisor;

import static org.junit.Assert.assertEquals;
import static org.junit.Assert.assertTrue;

import android.app.Activity;
import android.app.Instrumentation;
import android.content.Context;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.SystemClock;
import android.util.Log;
import androidx.test.ext.junit.runners.AndroidJUnit4;
import androidx.test.platform.app.InstrumentationRegistry;
import androidx.test.runner.lifecycle.ActivityLifecycleMonitorRegistry;
import androidx.test.runner.lifecycle.Stage;
import androidx.test.uiautomator.By;
import androidx.test.uiautomator.BySelector;
import androidx.test.uiautomator.UiDevice;
import androidx.test.uiautomator.UiObject2;
import androidx.test.uiautomator.Until;
import java.io.File;
import java.util.List;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import org.junit.Test;
import org.junit.runner.RunWith;

/** The whole way through the app against a stand-in node (mobile/test), started by mobile/test/emulator.sh. */
@RunWith(AndroidJUnit4.class)
public class AppTest {
    private static final long WAIT = 40000;
    private final Instrumentation in = InstrumentationRegistry.getInstrumentation();
    private final Context app = in.getTargetContext();
    private final UiDevice phone = UiDevice.getInstance(in);

    private UiObject2 find(BySelector by) {
        UiObject2 o = phone.wait(Until.findObject(by), WAIT);
        if (o == null) {
            shot("missing");
            throw new AssertionError("not on screen: " + by + "; there is" + onScreen());
        }
        return o;
    }

    private String onScreen() {
        StringBuilder there = new StringBuilder(" (" + phone.getCurrentPackageName() + ")");
        for (UiObject2 x : phone.findObjects(By.text(java.util.regex.Pattern.compile("(?s).+")))) there.append(" | ").append(x.getText());
        return there.toString();
    }

    private void shot(String name) {
        phone.takeScreenshot(new File(app.getExternalFilesDir(null), name + ".png"));
    }

    private void start() {
        app.startActivity(new Intent(app, ServersActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TASK));
    }

    private ServerActivity server() {
        ServerActivity[] found = new ServerActivity[1];
        in.runOnMainSync(() -> {
            for (Activity a : ActivityLifecycleMonitorRegistry.getInstance().getActivitiesInStage(Stage.RESUMED)) if (a instanceof ServerActivity) found[0] = (ServerActivity) a;
        });
        return found[0];
    }

    private String js(String code) throws InterruptedException {
        ServerActivity a = server();
        if (a == null || a.web == null) return "null";
        String[] r = {"null"};
        CountDownLatch done = new CountDownLatch(1);
        in.runOnMainSync(() -> a.web.evaluateJavascript("(()=>{try{return " + code + "}catch(e){return null}})()", v -> {
            r[0] = v;
            done.countDown();
        }));
        done.await(10, TimeUnit.SECONDS);
        return r[0];
    }

    private void until(String code) throws InterruptedException {
        long end = SystemClock.uptimeMillis() + WAIT;
        while (!"true".equals(js("!!(" + code + ")"))) {
            if (SystemClock.uptimeMillis() > end) {
                shot("timeout");
                throw new AssertionError("never true: " + code + "; page: " + js("location.href + ' ' + document.body.innerText.slice(0,600)") + "; on screen:" + onScreen());
            }
            SystemClock.sleep(300);
        }
    }

    @Test
    public void addTrustSignInAndUseAConsole() throws Exception {
        Bundle args = InstrumentationRegistry.getArguments();
        String node = args.getString("node"), print = args.getString("print"), print2 = args.getString("print2");
        for (Server s : Server.all(app)) s.remove(app);

        start();
        find(By.text("Add a server")).click();
        find(By.clazz("android.widget.EditText")).setText(node);
        find(By.text("Connect")).click();

        find(By.text("Is this your server?"));
        shot("1-trust");
        String shown = find(By.res("android", "message")).getText().replaceAll("\\s", "");
        assertTrue("shows the node's fingerprint", shown.contains(print));
        find(By.text("It matches")).click();

        until("document.querySelector('.ev-dlg input[autocomplete=username]')");
        assertEquals("the page's address is the node's own", "\"https://" + node + "\"", js("location.origin"));
        // the realms come from the node: the web view accepted the certificate too
        until("[...document.querySelectorAll('.ev-dlg option')].some((o) => o.textContent.includes('Linux PAM'))");
        shot("2-sign-in");
        js("(()=>{const set=(q,v)=>{const e=document.querySelector(q);e.value=v;e.dispatchEvent(new Event('input',{bubbles:true}))};set('.ev-dlg input[autocomplete=username]','root');set('.ev-dlg input[type=password]','secret');document.querySelector('.ev-dlg form').requestSubmit();return 1})()");
        // the notice about the risk comes once, before any page
        until("document.querySelector('.ev-dlg .ok input')");
        shot("2-risk");
        js("(()=>{document.querySelector('.ev-dlg .ok input').click();return 1})()");
        until("!document.querySelector('.ev-dlg button[type=submit]').disabled");
        js("(()=>{document.querySelector('.ev-dlg button[type=submit]').click();return 1})()");
        until("document.querySelector('.bnav') && document.body.innerText.includes('3 of 3 nodes')");
        shot("3-hypervisors");
        assertEquals("nothing to scroll sideways to", "true", js("document.documentElement.scrollWidth <= innerWidth"));

        // a console: Proxmox's own page in a frame, its websocket with the login cookie, and Easyvisor's watcher in it
        js("(()=>{document.querySelector('.bnav a[href=\"#/cts\"]').click();return 1})()");
        until("document.querySelector('main a[href=\"#/ct/200\"]')");
        js("(()=>{document.querySelector('main a[href=\"#/ct/200\"]').click();return 1})()");
        until("document.querySelector('nav.ctx a[href=\"#/ct/200/shell\"]')");
        js("(()=>{document.querySelector('nav.ctx a[href=\"#/ct/200/shell\"]').click();return 1})()");
        until("document.querySelector('#guest-console').contentDocument.body.dataset.ws === 'open'");
        assertEquals("the watcher is in the console", "false", js("/native code/.test(document.querySelector('#guest-console').contentWindow.WebSocket.toString())"));
        shot("4-console");

        // Back: the menu first, then the page before
        js("(()=>{[...document.querySelectorAll('.bnav button')].pop().click();return 1})()");
        until("document.querySelector('nav.ctx.open')");
        SystemClock.sleep(400);
        shot("5-menu");
        phone.pressBack();
        until("!document.querySelector('nav.ctx.open') && location.hash === '#/ct/200/shell'");
        phone.pressBack();
        until("location.hash === '#/ct/200'");

        // turning the phone keeps the page
        js("(()=>{window.kept=1;return 1})()");
        phone.setOrientationLeft();
        until("innerWidth > innerHeight && window.kept");
        SystemClock.sleep(800);
        shot("6-on-its-side");
        phone.setOrientationNatural();
        until("innerWidth < innerHeight && window.kept");

        // back to the list from the user menu
        js("(()=>{document.querySelector('.um .me').click();return 1})()");
        until("[...document.querySelectorAll('.umenu button')].some((b) => b.textContent === 'Servers')");
        js("(()=>{[...document.querySelectorAll('.umenu button')].find((b) => b.textContent === 'Servers').click();return 1})()");
        find(By.text("Add a server"));
        shot("7-servers");

        // the node shows another certificate than the accepted one: nothing gets through until the person accepts it
        Server s = Server.find(app, node);
        assertEquals("the node changed its certificate", 200, Certs.open(s, s.origin() + "/test/renew").getResponseCode());
        SystemClock.sleep(1000);
        app.startActivity(new Intent(app, ServerActivity.class).setData(Uri.parse(s.origin())).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK));
        find(By.text("The certificate has changed"));
        assertTrue("shows the new fingerprint", find(By.res("android", "message")).getText().replaceAll("\\s", "").contains(print2));
        SystemClock.sleep(3000);
        shot("8-changed");
        assertEquals("nothing came from the node", "false", js("document.body.innerText.includes('3 of 3 nodes')"));
        find(By.text("It matches")).click();
        until("document.body.innerText.includes('3 of 3 nodes')");
        Log.i("AppTest", "done, WebView " + js("navigator.userAgent"));
    }

    @Test
    public void addresses() {
        assertEquals("10.0.0.10:8006", Server.parse(" 10.0.0.10 ").authority());
        assertEquals("pve1.lan:8443", Server.parse("pve1.lan:8443").authority());
        assertEquals("pve1.lan:8006", Server.parse("https://PVE1.lan:8006/#v1:0").authority());
        assertEquals("https://pve1.lan", Server.parse("pve1.lan:443").origin());
        assertEquals("[fd00::5]:8006", Server.parse("fd00::5").authority());
        assertEquals("[fd00::5]:8007", Server.parse("[fd00::5]:8007").authority());
        for (String bad : List.of("", "http://pve1.lan", "a b", "root@pve1.lan", "pve1.lan:99999")) assertEquals(bad, null, Server.parse(bad));
        Server s = Server.parse("10.0.0.1");
        assertTrue(s.owns(Uri.parse("https://10.0.0.1:8006/api2/json/version")));
        for (String other : List.of("http://10.0.0.1:8006/", "https://10.0.0.1/", "https://10.0.0.2:8006/", "https://10.0.0.1.evil.test:8006/", "https://10.0.0.1:8006@evil.test/")) assertTrue(other, !s.owns(Uri.parse(other)));
    }
}
