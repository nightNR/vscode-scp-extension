package org.sphereserver.scp;

import com.intellij.execution.ExecutionException;
import com.intellij.execution.configurations.GeneralCommandLine;
import com.intellij.openapi.project.Project;
import com.intellij.openapi.util.SystemInfo;
import com.intellij.openapi.vfs.VirtualFile;
import com.intellij.platform.lsp.api.LspServerSupportProvider;
import com.intellij.platform.lsp.api.ProjectWideLspServerDescriptor;
import com.intellij.util.EnvironmentUtil;
import org.jetbrains.annotations.NotNull;
import org.jetbrains.annotations.Nullable;

import java.io.File;
import java.nio.charset.StandardCharsets;
import java.nio.file.Files;
import java.nio.file.InvalidPathException;
import java.nio.file.Path;

/**
 * Starts the bundled language server when a script is opened.
 * <p>
 * Newer IDEs deprecate these classes in favour of renamed ones, but the older
 * names are the ones that every supported version has.
 */
public final class ScpLspServerSupportProvider implements LspServerSupportProvider {
    @Override
    public void fileOpened(@NotNull Project project,
                           @NotNull VirtualFile file,
                           @NotNull LspServerStarter serverStarter) {
        if (ScpFiles.isScript(file)) {
            serverStarter.ensureServerStarted(new Descriptor(project));
        }
    }

    private static final class Descriptor extends ProjectWideLspServerDescriptor {
        Descriptor(@NotNull Project project) {
            super(project, "SphereScript");
        }

        @Override
        public boolean isSupportedFile(@NotNull VirtualFile file) {
            return ScpFiles.isScript(file);
        }

        @Override
        public @NotNull String getLanguageId(@NotNull VirtualFile file) {
            return "scp";
        }

        @Override
        public @NotNull GeneralCommandLine createCommandLine() throws ExecutionException {
            Path server = ScpFiles.inPlugin("server/server.js");
            if (server == null || !Files.isRegularFile(server)) {
                throw new ExecutionException("The SphereScript language server is missing from the plugin.");
            }
            Path node = findNode();
            if (node == null) {
                throw new ExecutionException(
                        "Node.js was not found on PATH. Install Node.js 18 or newer and restart the IDE.");
            }
            return new GeneralCommandLine(node.toString(), server.toString(), "--stdio")
                    .withCharset(StandardCharsets.UTF_8);
        }

        /** EnvironmentUtil knows the PATH of the login shell, which an IDE started from the macOS Dock lacks. */
        private static @Nullable Path findNode() {
            String path = EnvironmentUtil.getValue("PATH");
            if (path == null) {
                return null;
            }
            String name = SystemInfo.isWindows ? "node.exe" : "node";
            for (String directory : path.split(File.pathSeparator)) {
                if (directory.isEmpty()) {
                    continue;
                }
                try {
                    Path candidate = Path.of(directory, name);
                    if (Files.isRegularFile(candidate) && Files.isExecutable(candidate)) {
                        return candidate;
                    }
                } catch (InvalidPathException ignored) {
                    // A broken PATH entry, for example one with quotes; the next one may do.
                }
            }
            return null;
        }
    }
}
