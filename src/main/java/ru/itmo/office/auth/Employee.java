package ru.itmo.office.auth;

public record Employee(int id, String login, String name, int officeId, String office,
                       Integer managerId, String managerName, String managerLogin,
                       int keeperId, String keeperName, String keeperLogin,
                       String deputyName, String deputyLogin,
                       boolean keeper, boolean manager, boolean leadsOffice, boolean admin) {
    public boolean director() {
        return managerId == null;
    }
}
