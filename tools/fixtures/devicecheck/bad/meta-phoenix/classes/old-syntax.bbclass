# Old override syntax in a name: BitBake stops parsing on it.
example_remove_things() {
    rm -f "$1"/things
}
EXAMPLE_append_ok = "1"
# Not a name: an operation in the new syntax is fine.
DEPENDS:append = " other"
