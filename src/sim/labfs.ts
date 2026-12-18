// The files that live on the controller in ~/ansible-lab.
// Playbooks and roles here are real YAML: the simulator parses and executes them,
// so what you see in the explorer is exactly what runs.

export const LAB_FILES: Record<string, string> = {
  'ansible.cfg': `[defaults]
inventory         = inventory.ini
remote_user       = ansible
host_key_checking = False
roles_path        = ./roles

[privilege_escalation]
become_method = sudo
`,

  'site.yml': `---
# site.yml - the whole fleet in one command
- name: Baseline every server
  hosts: all
  become: true
  roles:
    - common
    - users

- name: Configure the web tier
  hosts: webservers
  become: true
  roles:
    - nginx
`,

  'users.yml': `---
# users.yml - just manage people
- name: Manage team user accounts
  hosts: all
  become: true
  roles:
    - users
`,

  'webservers.yml': `---
# webservers.yml - just the web tier
- name: Configure the web tier
  hosts: webservers
  become: true
  roles:
    - nginx
`,

  'hello.yml': `---
# hello.yml - the smallest useful playbook (no roles)
- name: Say hello
  hosts: all
  gather_facts: true
  tasks:
    - name: Print a greeting
      ansible.builtin.debug:
        msg: "Hello from {{ inventory_hostname }} running {{ ansible_distribution }} {{ ansible_distribution_version }}"
`,

  // ---------------- role: common ----------------
  'roles/common/defaults/main.yml': `---
common_packages:
  - vim-enhanced
  - chrony
  - tmux
  - bash-completion
`,
  'roles/common/tasks/main.yml': `---
- name: Install baseline packages
  ansible.builtin.dnf:
    name: "{{ common_packages }}"
    state: present

- name: Make sure time sync is running
  ansible.builtin.service:
    name: chronyd
    state: started
    enabled: true

- name: Set the message of the day
  ansible.builtin.template:
    src: motd.j2
    dest: /etc/motd
    mode: "0644"
`,
  'roles/common/templates/motd.j2': `==================================================
  {{ inventory_hostname }} is managed by Ansible
  {{ ansible_distribution }} {{ ansible_distribution_version }} | {{ ansible_default_ipv4.address }}
  Manual changes will be overwritten!
==================================================
`,

  // ---------------- role: users ----------------
  'roles/users/defaults/main.yml': `---
admin_group: devops

team_members:
  - name: alice
    comment: Alice Nguyen
    uid: 2001
    ssh_key: ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIGq alice@laptop
  - name: bob
    comment: Bob Martinez
    uid: 2002
    ssh_key: ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIHb bob@laptop
  - name: carol
    comment: Carol Smith
    uid: 2003
    ssh_key: ssh-ed25519 AAAAC3NzaC1lZDI1NTE5AAAAIKc carol@laptop

departed_users:
  - dave
`,
  'roles/users/tasks/main.yml': `---
- name: Ensure the admin group exists
  ansible.builtin.group:
    name: "{{ admin_group }}"
    state: present

- name: Create team member accounts
  ansible.builtin.user:
    name: "{{ item.name }}"
    comment: "{{ item.comment }}"
    uid: "{{ item.uid }}"
    groups: "{{ admin_group }}"
    append: true
    shell: /bin/bash
    state: present
  loop: "{{ team_members }}"
  loop_control:
    label: "{{ item.name }}"

- name: Install SSH public keys
  ansible.posix.authorized_key:
    user: "{{ item.name }}"
    key: "{{ item.ssh_key }}"
    state: present
  loop: "{{ team_members }}"
  loop_control:
    label: "{{ item.name }}"

- name: Let the admin group use sudo
  ansible.builtin.copy:
    content: "%{{ admin_group }} ALL=(ALL) NOPASSWD: ALL\\n"
    dest: "/etc/sudoers.d/{{ admin_group }}"
    mode: "0440"

- name: Remove accounts for people who have left
  ansible.builtin.user:
    name: "{{ item }}"
    state: absent
    remove: true
  loop: "{{ departed_users }}"
`,

  // ---------------- role: nginx ----------------
  'roles/nginx/defaults/main.yml': `---
nginx_port: 80
nginx_worker_connections: 2048
site_title: Deployed with Ansible!
`,
  'roles/nginx/tasks/main.yml': `---
- name: Install nginx
  ansible.builtin.dnf:
    name: nginx
    state: present

- name: Deploy nginx.conf
  ansible.builtin.template:
    src: nginx.conf.j2
    dest: /etc/nginx/nginx.conf
    mode: "0644"
  notify: restart nginx

- name: Deploy the landing page
  ansible.builtin.template:
    src: index.html.j2
    dest: /usr/share/nginx/html/index.html
    mode: "0644"

- name: Open HTTP in the firewall
  ansible.posix.firewalld:
    service: http
    permanent: true
    immediate: true
    state: enabled

- name: Start and enable nginx
  ansible.builtin.service:
    name: nginx
    state: started
    enabled: true
`,
  'roles/nginx/handlers/main.yml': `---
- name: restart nginx
  ansible.builtin.service:
    name: nginx
    state: restarted
`,
  'roles/nginx/templates/nginx.conf.j2': `# Managed by Ansible - do not edit by hand
user nginx;
worker_processes auto;
error_log /var/log/nginx/error.log;

events {
    worker_connections {{ nginx_worker_connections }};
}

http {
    server {
        listen       {{ nginx_port }};
        server_name  {{ inventory_hostname }};
        root         /usr/share/nginx/html;
    }
}
`,
  'roles/nginx/templates/index.html.j2': `<!doctype html>
<html>
  <head><title>{{ site_title }}</title></head>
  <body>
    <h1>{{ site_title }}</h1>
    <p>Served by {{ inventory_hostname }} ({{ ansible_default_ipv4.address }})</p>
  </body>
</html>
`,
};

export const PLAYBOOKS = ['site.yml', 'users.yml', 'webservers.yml', 'hello.yml'];
