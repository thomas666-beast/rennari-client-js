use strict;
use warnings;
use lib "$ENV{RENNARI_PERL_DIR}/lib";
use Mojolicious::Lite;
use Mojo::Server::Daemon;
use Mojo::Rennari::Server;

my $rennari = Mojo::Rennari::Server->new(
    mock     => 1,
    recovery => 1,
);

$rennari->on('echo' => sub {
    my ($c, $p) = @_;
    $c->rennari->send_to_self('echo_back', $p);
    return undef;
});

$rennari->on('reply_me' => sub {
    my ($c, $p) = @_;
    return { got => $p };
});

$rennari->on('join' => sub {
    my ($c, $p) = @_;
    $c->rennari->join($p->{room});
    return { ok => 1 };
});

$rennari->on('room_msg' => sub {
    my ($c, $p) = @_;
    $c->rennari->broadcast_to_room($p->{room}, 'room_msg', $p);
    return undef;
});

my $chat = $rennari->namespace('/chat');
$chat->on('hello' => sub {
    my ($c, $p) = @_;
    $c->rennari->send_to_self('hello_back', { from => '/chat', got => $p });
    return undef;
});

websocket '/ws' => sub {
    my $c = shift;
    $rennari->websocket_route($c);
};

my $daemon = Mojo::Server::Daemon->new(
    app    => app,
    listen => ['http://127.0.0.1'],
    silent => 1,
);
$daemon->start;
my $port = $daemon->ports->[0];
print "$port\n";
STDOUT->flush;

Mojo::IOLoop->start;
