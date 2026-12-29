package PVE::HTTPServer;
# Stand-in, for the tests only. As in Proxmox's own class, a program that runs as
# root gets no write token check and no forwarding to pvedaemon.
use strict;
use warnings;
use PVE::RPCEnvironment;
use PVE::AccessControl;
use PVE::API2;
use PVE::Exception;

sub auth_handler {
    my ($self, $method, $path, $ticket, $token, $api_token, $ip) = @_;
    my $user;
    if ($path !~ m{^/access/(?:domains|ticket)$}) {
        die "No ticket\n" if !$ticket;
        ($user) = eval { PVE::AccessControl::verify_ticket($ticket) };
        die "Authentication failed!\n" if $@ || ref $user || $user eq 'disabled@pve';
    }
    $self->{rpcenv}->set_user($user);
    return { userid => $user, ticket => $ticket, token => $token };
}

sub rest_handler {
    my ($self, $ip, $method, $path, $auth, $params) = @_;
    my $info = PVE::API2::find($method, $path) or return { status => 501, message => "Method '$method $path' not implemented" };
    my $data = eval {
        die PVE::Exception->new("Permission check failed (/vms, $info->{priv})\n", code => 403) if $info->{priv} && $auth->{userid} eq 'viewer@pve';
        return undef if $info->{node} && $info->{node} ne 'pve1';
        $info->{code}->($self->{rpcenv}, $params);
    };
    if (my $e = $@) { return ref $e ? { status => $e->{code}, message => $e->{msg}, errors => $e->{errors} } : { status => 500, message => $e }; }
    return { proxy => '192.0.2.2', proxynode => $info->{node}, proxy_params => $params } if $info->{node} && $info->{node} ne 'pve1';
    return { status => 200, data => $data };
}
1;
