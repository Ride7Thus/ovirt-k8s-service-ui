#!/bin/sh
# Builds the RPMs in an EL9 container (the host needs only podman or docker).
#   packaging/build-rpm.sh rpm|srpm <version> <image>
# The -image RPM is built as well when dist/ovirt-k8s-service-ui-image.tar
# exists (make image-tar).
set -eu
target=${1:-rpm}
version=${2:?version}
image=${3:?image}
engine=$(command -v podman || command -v docker)
root=$(cd "$(dirname "$0")/.." && pwd)

"$engine" run --rm -v "$root:/work:z" -w /work quay.io/centos/centos:stream9 \
    sh -euc '
target=$1; version=$2; image=$3
name=ovirt-k8s-service-ui-plugin
top=/work/dist/rpmbuild
dnf -q -y install rpm-build systemd-rpm-macros tar gzip >/dev/null
mkdir -p "$top/SOURCES"
# the source tarball holds what the noarch -podman and -docker packages install
tar -czf "$top/SOURCES/$name-$version.tar.gz" --transform "s,^,$name-$version/," \
    plugin packaging LICENSE AUTHORS README.md docs/install.md
flag=-ba
[ "$target" = srpm ] && flag=-bs
rpmbuild $flag --define "_topdir $top" --define "ui_version $version" --define "ui_image $image" \
    packaging/$name.spec
if [ "$target" = rpm ] && [ -f dist/ovirt-k8s-service-ui-image.tar ]; then
    cp dist/ovirt-k8s-service-ui-image.tar LICENSE "$top/SOURCES/"
    # of the architecture of the image, which make image-tar PLATFORM=... may have set
    arch=$(/usr/bin/python3 -I -c "
import json, tarfile
with tarfile.open(\"dist/ovirt-k8s-service-ui-image.tar\") as t:
    config = json.load(t.extractfile(\"manifest.json\"))[0][\"Config\"]
    print({\"amd64\": \"x86_64\", \"arm64\": \"aarch64\"}[json.load(t.extractfile(config))[\"architecture\"]])")
    rpmbuild -bb --target "$arch" --define "_topdir $top" --define "ui_version $version" \
        packaging/ovirt-k8s-service-ui-image.spec
fi
find "$top/RPMS" "$top/SRPMS" -name "*.rpm" 2>/dev/null | sed "s,^/work/,,"
' sh "$target" "$version" "$image"
