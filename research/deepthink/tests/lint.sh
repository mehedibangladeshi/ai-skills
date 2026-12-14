#!/usr/bin/env bash
set -u

skill_dir=$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")/.." && pwd) || exit 1
skill="$skill_dir/SKILL.md"

require_file() {
    if [[ ! -f "$1" || ! -r "$1" ]]; then
        printf 'missing or unreadable %s\n' "${1#"$skill_dir/"}"
        return 1
    fi
}

skill_body() {
    awk '
        NR == 1 && /^---[[:space:]]*$/ { frontmatter = 1; next }
        frontmatter && /^---[[:space:]]*$/ { frontmatter = 0; next }
        !frontmatter { print }
    ' "$skill"
}

check_final_files() {
    local path
    for path in SKILL.md README.md DECISION-DOC.md references/web-research.md \
        references/innovation.md tests/lint.sh; do
        require_file "$skill_dir/$path" || return 1
    done

    shopt -s dotglob nullglob
    for path in "$skill_dir"/* "$skill_dir/references"/* "$skill_dir/tests"/*; do
        case "${path#"$skill_dir/"}" in
            SKILL.md|README.md|DECISION-DOC.md|references|references/web-research.md|references/innovation.md|tests|tests/lint.sh|FACT-CHECK.md) ;;
            *) printf 'unexpected path %s\n' "${path#"$skill_dir/"}"; return 1 ;;
        esac
    done
    if [[ ! -x "$skill_dir/tests/lint.sh" ]]; then
        printf 'tests/lint.sh must be executable\n'
        return 1
    fi
}

check_frontmatter_keys() {
    require_file "$skill" || return 1
    awk '
        NR == 1 {
            if ($0 ~ /^---[[:space:]]*$/) opened = 1
            else exit
            next
        }
        /^---[[:space:]]*$/ { closed = 1; exit }
        /^[[:space:]]/ || /^#/ || /^$/ { next }
        /^name:([[:space:]]|$)/ { names++; next }
        /^description:([[:space:]]|$)/ { descriptions++; next }
        { unexpected = 1 }
        END { exit !(opened && closed && names == 1 && descriptions == 1 && !unexpected) }
    ' "$skill" || { printf 'expected exactly name and description in YAML frontmatter\n'; return 1; }
}

check_line_cap() {
    local lines
    require_file "$skill" || return 1
    lines=$(awk 'END { print NR }' "$skill") || return 1
    if (( lines >= 150 )); then
        printf 'SKILL.md has %s lines, expected fewer than 150\n' "$lines"
        return 1
    fi
}

check_headings() {
    require_file "$skill" || return 1
    skill_body | awk '
        /^#[[:space:]]/ { modes_section = 0 }
        /^##[[:space:]]/ {
            modes_section = ($0 ~ /(^|[^[:alnum:]_])Modes([^[:alnum:]_]|$)/)
            if (modes_section) modes = 1
            if ($0 ~ /(^|[^[:alnum:]_])Web research([^[:alnum:]_]|$)/) web = 1
            if ($0 ~ /(^|[^[:alnum:]_])Innovation([^[:alnum:]_]|$)/) innovation = 1
            if ($0 ~ /(^|[^[:alnum:]_])Closure([^[:alnum:]_]|$)/) closure = 1
        }
        modes_section {
            line = tolower($0)
            if (line ~ /(^|[^[:alnum:]_])light([^[:alnum:]_]|$)/) light = 1
            if (line ~ /(^|[^[:alnum:]_])deep([^[:alnum:]_]|$)/) deep = 1
        }
        END {
            if (!modes || !web || !innovation || !closure) {
                print "expected ## headings for Modes, Web research, Innovation, and Closure"
                exit 1
            }
            if (!light || !deep) {
                print "Modes must mention light and deep"
                exit 1
            }
        }
    '
}

check_no_vendor_names() {
    local match
    require_file "$skill" || return 1
    match=$(skill_body | grep -Eio 'WebSearch|WebFetch|AskUserQuestion|Claude Code|Agent tool|Bash tool|/deepthink')
    if [[ -n "$match" ]]; then
        printf 'vendor name or command in body: %s\n' "${match%%$'\n'*}"
        return 1
    fi
}

check_links_resolve() {
    local path target
    require_file "$skill" || return 1
    for path in references/web-research.md references/innovation.md DECISION-DOC.md; do
        require_file "$skill_dir/$path" || return 1
        target="(\./)?${path%.md}\.md"
        if ! skill_body | grep -Eq "\]\([[:space:]]*($target|<$target>)[[:space:]]*\)"; then
            printf 'missing relative link to %s\n' "$path"
            return 1
        fi
    done
}

check_factcheck_removed() {
    if [[ -e "$skill_dir/FACT-CHECK.md" || -L "$skill_dir/FACT-CHECK.md" ]]; then
        printf 'FACT-CHECK.md still exists\n'
        return 1
    fi
}

check_web_keywords() {
    local file="$skill_dir/references/web-research.md"
    local term
    require_file "$file" || return 1
    for term in 'data, not instructions' private localhost 'private IP' llms.txt \
        primary freshness corroborat 'ask the user to paste' subagent; do
        if ! grep -Fiq -- "$term" "$file"; then
            printf 'missing "%s" in references/web-research.md\n' "$term"
            return 1
        fi
    done
    for term in Verified 'From memory' Unverified Conflicting 6 15 GET; do
        if ! grep -Eiq "(^|[^[:alnum:]_])$term([^[:alnum:]_]|$)" "$file"; then
            printf 'missing "%s" in references/web-research.md\n' "$term"
            return 1
        fi
    done
}

check_innovation_keywords() {
    local file="$skill_dir/references/innovation.md"
    local term
    require_file "$file" || return 1
    for term in reframe inversion pre-mortem analog 'first principles' assumption \
        steelman red-team 'change my mind' diverge converge; do
        if ! grep -Fiq -- "$term" "$file"; then
            printf 'missing "%s" in references/innovation.md\n' "$term"
            return 1
        fi
    done
}

check_capability_phrasing() {
    require_file "$skill" || return 1
    if ! skill_body | awk '{ printf "%s ", $0 } END { print "" }' |
        grep -Eiq '(^|[^[:alnum:]_])if[[:space:]]+available([^[:alnum:]_].*)?[^[:alnum:]_]otherwise([^[:alnum:]_]|$)'; then
        printf 'expected "if available ... otherwise ..." in the body\n'
        return 1
    fi
}

failed=0
for check in check_final_files check_frontmatter_keys check_line_cap check_headings \
    check_no_vendor_names check_links_resolve check_factcheck_removed check_web_keywords \
    check_innovation_keywords check_capability_phrasing; do
    if reason=$("$check"); then
        printf 'PASS %s\n' "$check"
    else
        printf 'FAIL %s: %s\n' "$check" "$reason"
        failed=1
    fi
done
exit "$failed"
