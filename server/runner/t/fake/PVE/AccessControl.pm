package PVE::AccessControl;
# Stand-in, for the tests only. A ticket is "PVE:user:ok", a write token "user:ok".
use strict;
use warnings;
sub verify_ticket {
    my ($t) = @_;
    return ({ tfa => 1 }, 0) if $t =~ /^PVE:!tfa!/;
    die "permission denied - invalid ticket\n" if $t !~ /^PVE:([a-z]+\@pve|root\@pam):ok$/;
    return ($1, 5);
}
sub verify_csrf_prevention_token {
    my ($user, $token) = @_;
    die "Permission denied - invalid csrf token\n" if $token ne "$user:ok";
    return;
}
1;
