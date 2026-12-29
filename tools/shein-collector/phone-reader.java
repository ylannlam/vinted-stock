import android.accessibilityservice.AccessibilityServiceInfo;
import android.app.UiAutomation;
import android.graphics.Rect;
import android.view.accessibility.AccessibilityNodeInfo;
import android.view.accessibility.AccessibilityWindowInfo;
import com.android.uiautomator.core.UiAutomationShellWrapper;
import java.io.PrintStream;

// Lit l'écran du téléphone comme « uiautomator dump », sans attendre que la page arrête de bouger (sur Temu, un compteur bouge
// dix fois par seconde et l'outil d'Android abandonne). Lecture seule : n'appuie sur rien, n'enregistre rien.
// « windows » : toutes les fenêtres, dont la bulle du presse-papiers.
public final class Lecteur {
  static final StringBuilder out = new StringBuilder("<hierarchy>");
  static int count = 0;
  static void value(String name, CharSequence v) {
    out.append(' ').append(name).append("=\"");
    if (v != null) for (int i = 0; i < v.length() && i < 2000; i++) {
      char c = v.charAt(i);
      if (c == '&') out.append("&amp;"); else if (c == '<') out.append("&lt;"); else if (c == '>') out.append("&gt;");
      else if (c == '"') out.append("&quot;"); else if (c < 32) out.append(' '); else out.append(c);
    }
    out.append('"');
  }
  static void read(AccessibilityNodeInfo node, int depth) {
    if (node == null || depth > 60 || count > 4000 || !node.isVisibleToUser()) return;
    count++;
    Rect r = new Rect();
    node.getBoundsInScreen(r);
    out.append("<node");
    value("text", node.getText());
    value("resource-id", node.getViewIdResourceName());
    value("class", node.getClassName());
    value("content-desc", node.getContentDescription());
    out.append(" bounds=\"[").append(r.left).append(',').append(r.top).append("][").append(r.right).append(',').append(r.bottom).append("]\">");
    for (int i = 0; i < node.getChildCount(); i++) read(node.getChild(i), depth + 1);
    out.append("</node>");
  }
  public static void main(String[] args) throws Exception {
    boolean windows = args.length > 0 && args[0].equals("windows");
    UiAutomationShellWrapper wrapper = new UiAutomationShellWrapper();
    wrapper.connect();
    try {
      UiAutomation ui = wrapper.getUiAutomation();
      if (windows) {
        AccessibilityServiceInfo info = ui.getServiceInfo();
        info.flags |= 64; // FLAG_RETRIEVE_INTERACTIVE_WINDOWS
        ui.setServiceInfo(info);
      }
      for (int k = 0; k < 8 && count == 0; k++) {
        if (k > 0) Thread.sleep(200);
        if (windows) for (AccessibilityWindowInfo w : ui.getWindows()) read(w.getRoot(), 0);
        else read(ui.getRootInActiveWindow(), 0);
      }
    } finally { wrapper.disconnect(); }
    PrintStream p = new PrintStream(System.out, false, "UTF-8");
    p.print(out.append("</hierarchy>"));
    p.flush();
    System.exit(0);
  }
}
