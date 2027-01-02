# oVirt WebAdmin UI plugin (Compute -> Kubernetes) for ovirt-k8s-service.
# The plugin only adds the menu entry; the UI runs as a container on the
# engine host behind the engine's Apache. One package per container engine,
# the two conflict with each other:
#   ovirt-k8s-service-ui-plugin-podman  quadlet unit (podman >= 4.4)
#   ovirt-k8s-service-ui-plugin-docker  systemd unit running docker
# Both provide ovirt-k8s-service-ui-plugin and install the same plugin,
# Apache configuration, prepare unit and ui.env; the unit is named
# ovirt-k8s-service-ui in both.
#
#   rpmbuild -ba --define 'ui_version 0.1.0' [--define 'ui_image ovirt-k8s-service-ui:latest'] ...

%{!?ui_version: %global ui_version 0.0.0}
# a local image name without registry: built, loaded (the -image RPM) or
# pulled and tagged on the host; the units never pull
%{!?ui_image: %global ui_image ovirt-k8s-service-ui:%{ui_version}}
%global service ovirt-k8s-service-ui
%global ui_port 8095

Name:           ovirt-k8s-service-ui-plugin
Version:        %{ui_version}
Release:        1%{?dist}
Summary:        oVirt WebAdmin UI for ovirt-k8s-service (Compute -> Kubernetes)
License:        GPLv2
URL:            https://github.com/Ride7Thus/ovirt-k8s-service-ui
Source0:        %{name}-%{version}.tar.gz
BuildArch:      noarch

BuildRequires:  systemd-rpm-macros

%global common_requires \
Provides:       %{name} = %{version}-%{release} \
Requires:       httpd \
Requires:       mod_ssl \
Requires:       python3 \
Requires:       curl \
Requires(post): policycoreutils-python-utils \
Requires(postun): policycoreutils-python-utils \
Recommends:     ovirt-k8s-service \
Recommends:     ovirt-engine-webadmin-portal

%global common_description \
Web UI of ovirt-k8s-service in oVirt WebAdmin: Kubernetes clusters with\
their node groups, nodes and events, a creation wizard, kubeconfig files, the\
catalog of Kubernetes versions, a dashboard and the state of the service.\
It opens from Compute -> Kubernetes.\
\
The package installs the WebAdmin UI plugin (KubernetesPlugin), the Apache\
configuration that serves /ovirt-k8s-service-ui/ and the unit %{service}\
that runs the UI container (%{ui_image}).

%description
%{common_description}

%package podman
Summary:        oVirt WebAdmin UI for ovirt-k8s-service, run with podman
%{common_requires}
Requires:       podman >= 4.4
Conflicts:      %{name}-docker

%description podman
%{common_description}
The container runs with podman: a quadlet unit in
/etc/containers/systemd.

%package docker
Summary:        oVirt WebAdmin UI for ovirt-k8s-service, run with docker
%{common_requires}
Requires:       /usr/bin/docker
Conflicts:      %{name}-podman

%description docker
%{common_description}
The container runs with docker: a systemd unit running docker run.

%prep
%setup -q

%build

%install
install -d %{buildroot}%{_datadir}/ovirt-engine/ui-plugins/kubernetes-resources
install -m 0644 plugin/kubernetes.json %{buildroot}%{_datadir}/ovirt-engine/ui-plugins/kubernetes.json
install -m 0644 plugin/kubernetes-resources/* %{buildroot}%{_datadir}/ovirt-engine/ui-plugins/kubernetes-resources/
install -D -m 0644 packaging/httpd/z-ovirt-k8s-service-ui.conf %{buildroot}%{_sysconfdir}/httpd/conf.d/z-ovirt-k8s-service-ui.conf
install -D -m 0640 packaging/ovirt-k8s-service-ui.env %{buildroot}%{_sysconfdir}/%{service}/ui.env
install -D -m 0755 packaging/libexec/prepare %{buildroot}%{_libexecdir}/%{service}/prepare
install -D -m 0755 packaging/libexec/engine %{buildroot}%{_libexecdir}/%{service}/engine
install -D -m 0644 packaging/systemd/%{service}-prepare.service %{buildroot}%{_unitdir}/%{service}-prepare.service

sed 's|@IMAGE@|%{ui_image}|' packaging/systemd/%{service}.container > %{service}.container
install -D -m 0644 %{service}.container %{buildroot}%{_sysconfdir}/containers/systemd/%{service}.container
install -d %{buildroot}%{_sysconfdir}/containers/systemd/%{service}.container.d

sed 's|@IMAGE@|%{ui_image}|' packaging/systemd/%{service}-docker.service > %{service}.service
install -D -m 0644 %{service}.service %{buildroot}%{_unitdir}/%{service}.service

cat > common.files <<EOF
%%license LICENSE
%%doc README.md AUTHORS docs/install.md
%{_datadir}/ovirt-engine/ui-plugins/kubernetes.json
%{_datadir}/ovirt-engine/ui-plugins/kubernetes-resources/
%%config(noreplace) %{_sysconfdir}/httpd/conf.d/z-ovirt-k8s-service-ui.conf
%%dir %{_sysconfdir}/%{service}
%%config(noreplace) %%attr(0640,root,root) %{_sysconfdir}/%{service}/ui.env
%{_unitdir}/%{service}-prepare.service
%%dir %{_libexecdir}/%{service}
%{_libexecdir}/%{service}/prepare
%{_libexecdir}/%{service}/engine
EOF

%global common_post \
semanage port -a -t http_port_t -p tcp %{ui_port} 2>/dev/null || semanage port -m -t http_port_t -p tcp %{ui_port} 2>/dev/null || : \
systemctl daemon-reload >/dev/null 2>&1 || : \
if [ $1 -eq 1 ]; then \
    systemctl start %{service}.service >/dev/null 2>&1 || : \
else \
    systemctl try-restart %{service}.service >/dev/null 2>&1 || : \
fi \
systemctl try-reload-or-restart httpd.service >/dev/null 2>&1 || : \
if [ $1 -eq 1 ]; then \
    echo "ovirt-k8s-service-ui: image %{ui_image}; reload oVirt WebAdmin to see Compute -> Kubernetes." \
fi

%global common_preun \
if [ $1 -eq 0 ]; then \
    systemctl stop %{service}.service >/dev/null 2>&1 || : \
    systemctl disable %{service}.service >/dev/null 2>&1 || : \
fi

%global common_postun \
systemctl daemon-reload >/dev/null 2>&1 || : \
if [ $1 -eq 0 ]; then \
    semanage port -d -t http_port_t -p tcp %{ui_port} 2>/dev/null || : \
    systemctl try-reload-or-restart httpd.service >/dev/null 2>&1 || : \
fi

%post podman
%{common_post}

%post docker
systemctl daemon-reload >/dev/null 2>&1 || :
systemctl enable %{service}.service >/dev/null 2>&1 || :
%{common_post}

%preun podman
%{common_preun}

%preun docker
%{common_preun}

%postun podman
%{common_postun}

%postun docker
%{common_postun}

%files podman -f common.files
%{_sysconfdir}/containers/systemd/%{service}.container
%dir %{_sysconfdir}/containers/systemd/%{service}.container.d

%files docker -f common.files
%{_unitdir}/%{service}.service

%changelog
* Fri Jan 01 2027 Ride7Thus - 0.1.1-1
- Objects of oVirt, ovirt-autoscaling and ovirt-provider-ovn are links with
  their names instead of IDs; a VM opens the filtered list of Virtual Machines
- Live events of all clusters on the dashboard
- Dates in the locale of the browser, SSH keys behind a button
- The creation wizard and the state of the service tell which neighbour does not
  answer; no vNIC profiles of ovirt-autoscaling to choose from
- What a field is for is behind a question mark next to its name

* Mon Dec 28 2026 Ride7Thus - 0.1.0-1
- Compute -> Kubernetes for ovirt-k8s-service: clusters with a creation wizard,
  progress and problems, kubeconfig, node groups, nodes, events; the catalog of
  Kubernetes versions, a dashboard and the state of the service
- UI container with a BFF behind the engine's Apache; -podman and -docker packages
