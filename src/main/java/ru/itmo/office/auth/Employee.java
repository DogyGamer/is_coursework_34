package ru.itmo.office.auth;

public record Employee(int id, String login, String name, int officeId, String office,
                       Integer managerId, String managerName, boolean keeper, boolean manager) {}
