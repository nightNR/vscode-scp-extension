package org.sphereserver.scp;

import com.intellij.openapi.application.PathManager;
import com.intellij.openapi.vfs.VirtualFile;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.nio.file.Path;

/** Which files are scripts, and where the files installed next to the plugin jar are. */
final class ScpFiles {
    private ScpFiles() {
    }

    static boolean isScript(@NotNull VirtualFile file) {
        return "scp".equalsIgnoreCase(file.getExtension());
    }

    /** A path in the plugin directory: {@code <plugin>/lib/scp.jar}, {@code <plugin>/bundles}, ... */
    static @Nullable Path inPlugin(@NotNull String relativePath) {
        Path jar = PathManager.getJarForClass(ScpFiles.class);
        if (jar == null || jar.getParent() == null || jar.getParent().getParent() == null) {
            return null;
        }
        return jar.getParent().getParent().resolve(relativePath);
    }
}
