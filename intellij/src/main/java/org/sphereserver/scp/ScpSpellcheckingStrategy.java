package org.sphereserver.scp;

import com.intellij.openapi.project.DumbAware;
import com.intellij.openapi.util.TextRange;
import com.intellij.psi.PsiElement;
import com.intellij.psi.PsiFile;
import com.intellij.spellchecker.inspections.PlainTextSplitter;
import com.intellij.spellchecker.tokenizer.SpellcheckingStrategy;
import com.intellij.spellchecker.tokenizer.TokenConsumer;
import com.intellij.spellchecker.tokenizer.Tokenizer;
import org.jetbrains.annotations.NotNull;

import java.util.regex.Matcher;
import java.util.regex.Pattern;

/**
 * Limits spell checking of scripts to their comments.
 * <p>
 * To the IDE a TextMate file is one piece of text, and the TextMate plugin checks all
 * of it, so engine keywords are reported as typos. This strategy is registered ahead
 * of that one and claims script files only.
 */
public final class ScpSpellcheckingStrategy extends SpellcheckingStrategy implements DumbAware {
    /** "//" up to the end of the line, except after ":" as in a URL. */
    private static final Pattern COMMENT = Pattern.compile("(?<!:)//[^\\r\\n]*");

    private static final Tokenizer<PsiElement> COMMENTS = new Tokenizer<>() {
        @Override
        public void tokenize(@NotNull PsiElement element, @NotNull TokenConsumer consumer) {
            String text = element.getText();
            Matcher comment = COMMENT.matcher(text);
            while (comment.find()) {
                consumer.consumeToken(element, text, false, 0,
                        new TextRange(comment.start(), comment.end()), PlainTextSplitter.getInstance());
            }
        }
    };

    @Override
    public boolean isMyContext(@NotNull PsiElement element) {
        PsiFile file = element.getContainingFile();
        return file != null && ScpFiles.isScript(file.getViewProvider().getVirtualFile());
    }

    @Override
    public @NotNull Tokenizer<?> getTokenizer(PsiElement element) {
        // Only the file element belongs to the TextMate language; it holds the whole text.
        return element instanceof PsiFile ? COMMENTS : EMPTY_TOKENIZER;
    }
}
